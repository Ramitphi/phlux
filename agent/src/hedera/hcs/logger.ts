// HCS logger: create the agent's topic and publish decision / ledger messages.
// Submission uses gRPC to consensus nodes (blocked in the dev sandbox), so the SDK sits behind
// `HcsTransport` and tests inject a fake. Without credentials the logger runs in dryRun.
import {
  AccountId,
  Client,
  PrivateKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
} from '@hashgraph/sdk';
import type { Env } from '../../env';
import { logger as rootLogger, type Logger } from '../../logger';
import { hashscanMessageUrl, type HederaNetwork } from './mirror';
import { CHUNK_BYTES, DEFAULT_MAX_BYTES, encodeMessage, type PublishInput } from './schema';

export interface SubmitResult {
  sequenceNumber: number;
  /** "seconds.nanos", same format as the mirror node. */
  consensusTimestamp: string;
}

export interface HcsTransport {
  createTopic(memo: string): Promise<string>;
  submit(topicId: string, bytes: Uint8Array, maxChunks: number): Promise<SubmitResult>;
}

export interface PublishResult extends SubmitResult {
  dryRun: boolean;
  truncated: boolean;
  bytes: number;
  url?: string;
}

/** Real transport over `@hashgraph/sdk`. The operator key is the topic's submit key. */
export function sdkTransport(network: HederaNetwork, accountId: string, privateKeyHex: string): HcsTransport {
  const key = PrivateKey.fromStringECDSA(privateKeyHex);
  const client = (network === 'mainnet' ? Client.forMainnet() : Client.forTestnet()).setOperator(
    AccountId.fromString(accountId),
    key,
  );
  return {
    async createTopic(memo) {
      const tx = new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(key.publicKey);
      const receipt = await (await tx.execute(client)).getReceipt(client);
      if (!receipt.topicId) throw new Error('TopicCreate receipt has no topicId');
      return receipt.topicId.toString();
    },
    async submit(topicId, bytes, maxChunks) {
      const tx = new TopicMessageSubmitTransaction()
        .setTopicId(topicId)
        .setMessage(bytes)
        .setChunkSize(CHUNK_BYTES)
        .setMaxChunks(maxChunks);
      const responses = await tx.executeAll(client);
      // The last chunk completes the message; its record carries sequence number + timestamp.
      const record = await responses[responses.length - 1]!.getRecord(client);
      const seq = record.receipt.topicSequenceNumber;
      const ts = record.consensusTimestamp;
      return {
        sequenceNumber: seq ? Number(seq.toString()) : 0,
        consensusTimestamp: `${ts.seconds.toString()}.${String(ts.nanos.toNumber()).padStart(9, '0')}`,
      };
    },
  };
}

export interface HcsLoggerOptions {
  network?: HederaNetwork;
  /** Omit for dryRun. */
  transport?: HcsTransport;
  maxBytes?: number;
  log?: Logger;
}

export function createHcsLogger(opts: HcsLoggerOptions = {}) {
  const network = opts.network ?? 'testnet';
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const log = (opts.log ?? rootLogger).child({ mod: 'hcs' });
  const transport = opts.transport;
  const dryRun = !transport;
  let drySeq = 0;

  return {
    network,
    dryRun,

    async createTopic({ memo }: { memo: string }): Promise<string> {
      if (!transport) {
        const topicId = '0.0.0';
        log.info({ dryRun, memo, topicId }, 'hcs createTopic (dryRun)');
        return topicId;
      }
      const topicId = await transport.createTopic(memo);
      log.info({ memo, topicId, network }, 'hcs topic created');
      return topicId;
    },

    async publish(topicId: string, msg: PublishInput): Promise<PublishResult> {
      const { message, bytes, truncated } = encodeMessage(msg, maxBytes);
      if (truncated) log.warn({ topicId, kind: message.kind }, 'hcs reasoning truncated to fit');
      if (!transport) {
        const now = Date.now();
        const result = {
          sequenceNumber: ++drySeq,
          consensusTimestamp: `${Math.floor(now / 1000)}.${String((now % 1000) * 1e6).padStart(9, '0')}`,
          dryRun: true,
          truncated,
          bytes: bytes.length,
        };
        log.info({ topicId, message, ...result }, 'hcs publish (dryRun)');
        return result;
      }
      const maxChunks = Math.ceil(maxBytes / CHUNK_BYTES);
      const r = await transport.submit(topicId, bytes, maxChunks);
      const url = hashscanMessageUrl(network, r.consensusTimestamp);
      log.info({ topicId, kind: message.kind, ...r, url }, 'hcs message published');
      return { ...r, dryRun: false, truncated, bytes: bytes.length, url };
    },
  };
}

export type HcsLogger = ReturnType<typeof createHcsLogger>;

/** Build from env: real transport when HEDERA_ACCOUNT_ID + HEDERA_PRIVATE_KEY are set, else dryRun. */
export function hcsLoggerFromEnv(env: Env, log?: Logger): HcsLogger {
  const network = env.HEDERA_NETWORK;
  const transport =
    env.HEDERA_ACCOUNT_ID && env.HEDERA_PRIVATE_KEY
      ? sdkTransport(network, env.HEDERA_ACCOUNT_ID, env.HEDERA_PRIVATE_KEY)
      : undefined;
  return createHcsLogger({ network, transport, log });
}
