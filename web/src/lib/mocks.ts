// Mock responses used when the agent API is unreachable. Every value here is
// illustrative demo data: addresses are derived placeholders, never real tokens.
import { VAULT_CHAINS } from '@phlux/config';
import type {
  ChainKey,
  DecisionRecord,
  IssuerToken,
  RankedVenue,
  Side,
  VenueKind,
} from '@phlux/config';
import { getAddress, keccak256, toHex } from 'viem';
import type { AgentInfo, IntentResponse, Portfolio, QuoteResponse } from './api';
import { ensFor } from './ens';

const MOCK_REF_PX = 180;
const MOCK_OWNER = '0x000000000000000000000000000000000000dEaD' as const;

/** Deterministic fake address so the preview is stable for a given owner + handle. */
const fakeAddr = (seed: string) => getAddress(`0x${keccak256(toHex(seed)).slice(-40)}`);

export function agent(handle: string, owner: `0x${string}`, created = false): AgentInfo {
  return {
    ens: ensFor(handle),
    handle,
    owner,
    vaultAddress: fakeAddr(`vault:${owner.toLowerCase()}:${handle}`),
    chains: [...VAULT_CHAINS, 'hedera'],
    hcsTopicId: created ? '0.0.000000' : undefined,
    status: created ? 'created' : 'predicted',
  };
}

export const agentByEns = (ens: string) => agent(ens.split('.')[0] ?? ens, MOCK_OWNER, true);

const ROWS: [ChainKey, VenueKind, number, number][] = [
  ['base', 'uniswap', 1.0012, 0.04],
  ['robinhood', 'uniswap', 1.0021, 0.02],
  ['hedera', 'sodax', 1.0035, 0.01],
  ['ethereum', 'uniswap', 1.0009, 3.1],
];

export function quote(asset: string, side: Side, notionalUsd: number): QuoteResponse {
  const now = new Date().toISOString();
  const venues: RankedVenue[] = ROWS.map(([chain, venue, mult, gasUsd]) => {
    const avgPrice = MOCK_REF_PX * mult;
    const token: IssuerToken = {
      chain,
      address: fakeAddr(`token:${chain}:${asset}`),
      decimals: 18,
      symbol: asset.toUpperCase(),
      asset: asset.toUpperCase(),
      issuer: 'ondo',
      source: 'mock',
    };
    return {
      quote: {
        venue,
        chain,
        token,
        side,
        avgPrice,
        gasUsd,
        quotedAt: now,
        amountIn: String(notionalUsd * 1e6),
        amountOut: String(Math.floor((notionalUsd / avgPrice) * 1e18)),
      },
      effectivePrice: avgPrice * (1 + gasUsd / notionalUsd),
      premiumBps: Math.round((mult - 1) * 1e4),
      rebalanceCostUsd: 0,
      rank: 0,
      reasons: ['mock quote'],
    };
  })
    .sort((a, b) => a.effectivePrice - b.effectivePrice)
    .map((v, i) => ({ ...v, rank: i + 1 }));
  return { asset: asset.toUpperCase(), side, notionalUsd, referencePrice: MOCK_REF_PX, venues };
}

function decision(ens: string, intent: string, ts: string): DecisionRecord {
  const q = quote('GOOGL', 'buy', 50);
  const best = q.venues[0]!;
  return {
    v: 1,
    agent: ens,
    ts,
    intent,
    reference: { src: 'mock', px: MOCK_REF_PX, marketOpen: null },
    quotes: q.venues.map((v) => ({
      chain: v.quote.chain,
      venue: v.quote.venue,
      px: v.quote.avgPrice,
      gasUsd: v.quote.gasUsd,
      effective: v.effectivePrice,
    })),
    decision: 'execute',
    chain: best.quote.chain,
    reasoning: `Demo: ${best.quote.chain} had the lowest effective price after gas.`,
    txHashes: [],
  };
}

export const intent = (ens: string, text: string): IntentResponse => ({
  id: 'mock-intent',
  decision: decision(ens, text, new Date().toISOString()),
  quotes: quote('GOOGL', 'buy', 50),
});

export const decisions = (ens: string): DecisionRecord[] => [
  decision(ens, 'buy $50 of Google', '2026-12-05T15:00:00Z'),
];

export const portfolio = (ens: string): Portfolio => ({
  ens,
  totalUsd: 250,
  holdings: [
    { chain: 'base', symbol: 'USDC', amount: '200', valueUsd: 200 },
    { chain: 'robinhood', symbol: 'GOOGL', amount: '0.2777', valueUsd: 50 },
  ],
});
