// One-time admin helper (WP-29c): create the Phlux decisions topic and send a first "hello"
// message. The hello is not an HcsMessage (readers skip it), so it is submitted as raw bytes.
import {
  AccountId,
  Client,
  PrivateKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
} from '@hashgraph/sdk';
import type { HederaNetwork } from './mirror';

export const DECISIONS_TOPIC_MEMO = 'phlux decisions v1';

export interface TopicAdmin {
  /** Submit key = operator key; admin key (lets the operator update/delete the topic) is optional. */
  createTopic(memo: string, opts?: { adminKey?: boolean }): Promise<string>;
  submitRaw(topicId: string, bytes: Uint8Array): Promise<{ sequenceNumber: number }>;
}

export function helloMessage(agent: string, now: Date = new Date()) {
  return { v: 1 as const, kind: 'hello' as const, agent, ts: now.toISOString() };
}

export function sdkTopicAdmin(
  network: HederaNetwork,
  accountId: string,
  privateKeyHex: string,
): TopicAdmin {
  const key = PrivateKey.fromStringECDSA(privateKeyHex);
  const client = (network === 'mainnet' ? Client.forMainnet() : Client.forTestnet()).setOperator(
    AccountId.fromString(accountId),
    key,
  );
  return {
    async createTopic(memo, opts = {}) {
      const tx = new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(key.publicKey);
      if (opts.adminKey) tx.setAdminKey(key.publicKey);
      const receipt = await (await tx.execute(client)).getReceipt(client);
      if (!receipt.topicId) throw new Error('TopicCreate receipt has no topicId');
      return receipt.topicId.toString();
    },
    async submitRaw(topicId, bytes) {
      const tx = new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(bytes);
      const receipt = await (await tx.execute(client)).getReceipt(client);
      const seq = receipt.topicSequenceNumber;
      return { sequenceNumber: seq ? Number(seq.toString()) : 0 };
    },
  };
}
