// Production OrdersRouteDeps: SODAX-only pipeline, mirror association check, SODAX execute, HCS log.
import type { Quote, Venue } from '@phlux/config';
import { loadEnv } from '../env';
import { hcsLoggerFromEnv } from '../hedera/hcs';
import { quotePipeline } from '../pipeline';
import { defaultDeps } from '../pipeline/defaults';
import { checkAssociation, executeIntent, venue as sodaxVenue } from '../venues/sodax';
import type { OrdersRouteDeps } from '../api/orders';
import { collectTxHashes, hederaEvmSigner, hederaRefunder } from './hedera';
import type { OrderConfig } from './index';

export function liveOrderDeps(cfg: OrderConfig, src = process.env): OrdersRouteDeps {
  const env = loadEnv(src);
  const hcs = hcsLoggerFromEnv(env);
  const topicId = src.HCS_TOPIC_ID?.trim() || (hcs.dryRun ? '0.0.0' : undefined);
  const key = env.HEDERA_PRIVATE_KEY;
  const account = env.HEDERA_ACCOUNT_ID;
  const needKey = () => {
    if (!key || !account) throw new Error('HEDERA_ACCOUNT_ID / HEDERA_PRIVATE_KEY not set');
    return { key, account };
  };
  return {
    cfg,
    agentName: src.AGENT_ENS_NAME?.trim() || undefined,
    checkAssociation,
    async quote(req) {
      // Only SODAX on Hedera can deliver to a 0.0.x recipient; capture its executable quote.
      let quote: Quote | undefined;
      const capture: Venue = {
        ...sodaxVenue,
        quote: async (r) => (quote = await sodaxVenue.quote(r)),
      };
      const base = defaultDeps(src);
      const pipeline = await quotePipeline(
        { asset: req.asset, side: 'buy', notionalUsd: req.notionalUsd },
        { venues: async () => [capture], references: base.references, agentName: base.agentName },
      );
      return { quote, pipeline };
    },
    async execute(quote, recipient, dryRun) {
      // SODAX delivers straight to the recipient (dstAddress = recipient's EVM address), so no
      // second HTS transfer from the agent is needed.
      const hederaSigner = dryRun
        ? ({ getWalletAddress: async () => '0x0000000000000000000000000000000000000000' } as never)
        : hederaEvmSigner(needKey().key, env.RPC_URL_HEDERA);
      const r = await executeIntent({ quote, hederaSigner, recipientAccountId: recipient, dryRun });
      return { txIds: r.dryRun ? [] : collectTxHashes(r.swap) };
    },
    refund: (p) => {
      const { key: k, account: a } = needKey();
      return hederaRefunder(cfg.network, a, k)(p);
    },
    publish: async (msg) => (topicId ? hcs.publish(topicId, msg) : undefined),
  };
}
