import { vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Address, Hex } from 'viem';
import type { Quote, QuoteRequest, ReferencePrice, Venue } from '@phlux/config';
import {
  authMessage,
  type AccountAction,
  type AccountDeps,
  type VaultChainClient,
} from '../../src/accounts';
import type { PipelineDeps } from '../../src/pipeline';

export const NOW = Date.parse('2026-12-05T12:00:00Z');
export const FACTORY = '0x1111111111111111111111111111111111111111' as Address;
export const AGENT = '0x2222222222222222222222222222222222222222' as Address;
export const VAULT = '0x3333333333333333333333333333333333333333' as Address;

export async function signed(
  action: AccountAction,
  key: Hex = generatePrivateKey(),
  ts = NOW,
  nonce = 'abcdef1234',
) {
  const acct = privateKeyToAccount(key);
  const message = authMessage({
    action,
    owner: acct.address,
    timestamp: new Date(ts).toISOString(),
    nonce,
  });
  return { owner: acct.address, message, signature: await acct.signMessage({ message }) };
}

export function chainMock(deployed: string[] = []): VaultChainClient & { sent: string[] } {
  const sent: string[] = [];
  return {
    sent,
    predict: vi.fn(async () => VAULT),
    getCode: async (c) => (deployed.includes(c) ? '0x6080' : undefined),
    send: async (c) => {
      sent.push(c);
      return '0xabc' as Hex;
    },
  };
}

export const accountDeps = (over: Partial<AccountDeps> = {}): AccountDeps => ({
  vault: { factory: FACTORY, agent: AGENT, live: false },
  chain: chainMock(['base']),
  handles: new Map(),
  baseUrl: 'https://api.test',
  ...over,
});

// Pipeline fixtures: Uniswap on Base answers near the reference → live ranking, decision execute.
const iso = new Date(NOW).toISOString();
const uni: Venue = {
  kind: 'uniswap',
  supports: (c) => c === 'base',
  quote: async (r: QuoteRequest): Promise<Quote> => ({
    venue: 'uniswap',
    chain: r.token.chain,
    token: r.token,
    side: r.side,
    amountIn: r.amountIn,
    amountOut: '1',
    avgPrice: 300,
    gasUsd: 0.01,
    quotedAt: iso,
  }),
};
export const pipelineDeps = (over: Partial<PipelineDeps> = {}): PipelineDeps => ({
  venues: async () => [uni],
  references: async () => [
    {
      id: 'chainlink',
      available: () => true,
      price: async (asset): Promise<ReferencePrice> => ({
        asset,
        price: 300,
        source: 'chainlink',
        updatedAt: iso,
        marketOpen: true,
      }),
    },
  ],
  cash: async () => ({ base: 1000 }),
  now: () => new Date(NOW),
  venueTimeoutMs: 50,
  ...over,
});
