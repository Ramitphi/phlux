// Live ActionDeps for WP-51: full pipeline with SODAX capture, explicit TokenAssociate, and the
// existing SODAX execute + HCS publish from orders/live.ts. Never used by tests.
import { AccountId, Client, PrivateKey, TokenAssociateTransaction } from '@hashgraph/sdk';
import type { Quote, Venue } from '@phlux/config';
import { decisionRecord } from '../api/orders';
import { quotePipeline } from '../pipeline';
import { defaultDeps } from '../pipeline/defaults';
import { checkAssociation, venue as sodaxVenue } from '../venues/sodax';
import type { ActionConfig, ActionDeps } from './hedera-action';
import { orderConfig } from './index';
import { liveOrderDeps } from './live';

export function liveActionDeps(
  cfg: ActionConfig,
  src: Record<string, string | undefined>,
): ActionDeps {
  const orders = liveOrderDeps({ ...orderConfig(src), live: true }, src);
  return {
    checkAssociation,
    record: (p, recipient) =>
      decisionRecord(
        p,
        { asset: p.asset, notionalUsd: p.notionalUsd, recipient },
        orders.agentName ?? 'phlux.eth',
      ),
    async quote(asset, notionalUsd) {
      let quote: Quote | undefined;
      const capture: Venue = {
        ...sodaxVenue,
        quote: async (r) => (quote = await sodaxVenue.quote(r)),
      };
      const base = defaultDeps(src);
      const pipeline = await quotePipeline(
        { asset, side: 'buy', notionalUsd },
        {
          // Every venue competes; SODAX is swapped for the capturing copy. No pipeline HCS log:
          // the action logs one combined decision + execution message itself.
          venues: async () => (await base.venues()).map((v) => (v.kind === 'sodax' ? capture : v)),
          references: base.references,
          agentName: base.agentName,
        },
      );
      return { quote, pipeline };
    },
    async associate(tokenId) {
      const key = src.HEDERA_PRIVATE_KEY?.trim();
      if (!key || !cfg.accountId) throw new Error('HEDERA_ACCOUNT_ID / HEDERA_PRIVATE_KEY not set');
      const pk = PrivateKey.fromStringECDSA(key);
      const account = AccountId.fromString(cfg.accountId);
      const client = (
        cfg.network === 'mainnet' ? Client.forMainnet() : Client.forTestnet()
      ).setOperator(account, pk);
      try {
        const tx = await new TokenAssociateTransaction()
          .setAccountId(account)
          .setTokenIds([tokenId])
          .freezeWith(client)
          .sign(pk);
        const resp = await tx.execute(client);
        await resp.getReceipt(client);
        return resp.transactionId.toString();
      } finally {
        client.close();
      }
    },
    execute: (quote, recipient) => orders.execute(quote, recipient, false),
    publish: async (msg) =>
      (await orders.publish(msg)) as Awaited<ReturnType<ActionDeps['publish']>>,
  };
}
