// Mirror-node REST reader + HashScan links. Plain HTTPS, so it works where gRPC is blocked.
import { z } from 'zod';
import { hcsMessageSchema, type HcsMessage } from './schema';

export type HederaNetwork = 'mainnet' | 'testnet';

// Public mirror nodes: https://docs.hedera.com/hedera/core-concepts/mirror-nodes/hedera-mirror-node
export const MIRROR_URLS: Record<HederaNetwork, string> = {
  mainnet: 'https://mainnet-public.mirrornode.hedera.com',
  testnet: 'https://testnet.mirrornode.hedera.com',
};
// Explorer: https://hashscan.io (also config/src/chains/hedera.ts explorerUrl)
const HASHSCAN = 'https://hashscan.io';

export const hashscanTopicUrl = (network: HederaNetwork, topicId: string) =>
  `${HASHSCAN}/${network}/topic/${topicId}`;
/** HashScan resolves a transaction by its consensus timestamp ("seconds.nanos"). */
export const hashscanMessageUrl = (network: HederaNetwork, consensusTimestamp: string) =>
  `${HASHSCAN}/${network}/transaction/${consensusTimestamp}`;

const mirrorMessage = z.object({
  consensus_timestamp: z.string(),
  message: z.string(),
  sequence_number: z.number(),
  topic_id: z.string(),
  chunk_info: z
    .object({
      initial_transaction_id: z.object({
        account_id: z.string(),
        nonce: z.number(),
        transaction_valid_start: z.string(),
      }),
      number: z.number(),
      total: z.number(),
    })
    .nullish(),
});
const mirrorPage = z.object({
  messages: z.array(z.unknown()),
  links: z.object({ next: z.string().nullable() }).optional(),
});
type MirrorMessage = z.infer<typeof mirrorMessage>;

export interface TopicEntry {
  topicId: string;
  /** Sequence number / consensus timestamp of the last chunk (the one that completes the message). */
  sequenceNumber: number;
  consensusTimestamp: string;
  message: HcsMessage;
}

/**
 * Turn one mirror page into Phlux messages: reassembles chunks by initial transaction id and skips
 * anything that is malformed, incomplete (e.g. cut by the page boundary) or not a valid HcsMessage.
 * Output keeps the order of each message's final chunk in the page.
 */
export function parseMirrorPage(page: unknown): TopicEntry[] {
  const parsed = mirrorPage.safeParse(page);
  if (!parsed.success) return [];
  const groups = new Map<string, MirrorMessage[]>();
  const order: string[] = [];
  for (const raw of parsed.data.messages) {
    const m = mirrorMessage.safeParse(raw);
    if (!m.success) continue;
    const ci = m.data.chunk_info;
    const key = ci
      ? `${ci.initial_transaction_id.account_id}@${ci.initial_transaction_id.transaction_valid_start}#${ci.initial_transaction_id.nonce}`
      : `seq:${m.data.sequence_number}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m.data);
    if (!ci || ci.number === ci.total) order.push(key);
  }
  const out: TopicEntry[] = [];
  for (const key of order) {
    const chunks = groups.get(key)!.sort((a, b) => (a.chunk_info?.number ?? 1) - (b.chunk_info?.number ?? 1));
    const total = chunks[0]!.chunk_info?.total ?? 1;
    if (chunks.length !== total || chunks.some((c, i) => (c.chunk_info?.number ?? 1) !== i + 1)) continue;
    const bytes = Buffer.concat(chunks.map((c) => Buffer.from(c.message, 'base64')));
    let json: unknown;
    try {
      json = JSON.parse(bytes.toString('utf8'));
    } catch {
      continue;
    }
    const msg = hcsMessageSchema.safeParse(json);
    if (!msg.success) continue;
    const last = chunks[chunks.length - 1]!;
    out.push({
      topicId: last.topic_id,
      sequenceNumber: last.sequence_number,
      consensusTimestamp: last.consensus_timestamp,
      message: msg.data,
    });
  }
  return out;
}

export interface ReadTopicOptions {
  network?: HederaNetwork;
  /** Mirror page size (chunks, not messages); mirror max is 100. Default 25. */
  limit?: number;
  order?: 'asc' | 'desc';
  /** Override the mirror base URL (tests, private mirrors). */
  mirrorUrl?: string;
  fetch?: typeof fetch;
}

export async function readTopic(topicId: string, opts: ReadTopicOptions = {}): Promise<TopicEntry[]> {
  if (!/^\d+\.\d+\.\d+$/.test(topicId)) throw new Error(`invalid topic id: ${topicId}`);
  const base = opts.mirrorUrl ?? MIRROR_URLS[opts.network ?? 'testnet'];
  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
  const url = `${base}/api/v1/topics/${topicId}/messages?limit=${limit}&order=${opts.order ?? 'desc'}`;
  const res = await (opts.fetch ?? fetch)(url, { headers: { accept: 'application/json' } });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`mirror node ${res.status} for ${url}`);
  return parseMirrorPage(await res.json());
}
