// Live read-only smoke test against the public testnet mirror node (no keys, no transactions).
//   pnpm tsx src/hedera/hcs/scripts/smoke.ts [topicId]
// Without a topic id it picks the most recent CONSENSUSSUBMITMESSAGE on testnet. Third-party topics
// are not Phlux messages, so "0 valid" is expected; the point is that fetch + decode work.
import { MIRROR_URLS, hashscanTopicUrl, parseMirrorPage, readTopic } from '../mirror';

const base = MIRROR_URLS.testnet;
let topicId = process.argv[2];
if (!topicId) {
  const r = await fetch(`${base}/api/v1/transactions?transactionType=CONSENSUSSUBMITMESSAGE&limit=1&order=desc`);
  const body = (await r.json()) as { transactions: { entity_id: string }[] };
  topicId = body.transactions[0]?.entity_id;
  if (!topicId) throw new Error('no recent topic messages on testnet');
}
const raw = (await (await fetch(`${base}/api/v1/topics/${topicId}/messages?limit=5&order=desc`)).json()) as {
  messages: { sequence_number: number; message: string }[];
};
console.log(`topic ${topicId} (${hashscanTopicUrl('testnet', topicId)})`);
for (const m of raw.messages) {
  console.log(`  #${m.sequence_number}: ${Buffer.from(m.message, 'base64').toString('utf8').slice(0, 80)}`);
}
const entries = await readTopic(topicId, { network: 'testnet', limit: 5 });
console.log(`raw ${raw.messages.length} chunks → ${entries.length} valid Phlux messages (parse: ${parseMirrorPage(raw).length})`);
