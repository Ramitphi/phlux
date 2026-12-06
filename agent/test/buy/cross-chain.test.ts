// WP-63: pay on one vault chain, the agent bridges to the cheapest chain and buys there.
import { describe, expect, it, vi } from 'vitest';
import type { Quote, QuoteRequest, Venue } from '@phlux/config';
import { tokensFor } from '@phlux/config';
import { oneClickBuy, type BuyDeps, type BuyRequest } from '../../src/buy';
import type { BuyChain } from '../../src/buy/chain';
import type { VaultDecisionRecord } from '../../src/hedera/hcs/schema';
import { pipelineDeps } from '../accounts/helpers';
import {
  ADMIN_KEY,
  NOW,
  VAULT,
  buyDeps,
  hash,
  mockRpc,
  signAuthorization,
  signPermit,
} from './helpers';

const allLive = {
  VAULTS_LIVE: 'true',
  ENS_REGISTER_LIVE: 'true',
  EXECUTE_LIVE: 'true',
  FACTORY_ADMIN_PRIVATE_KEY: ADMIN_KEY,
};
const robinhoodVenue: Venue = {
  kind: 'uniswap',
  supports: (c) => c === 'robinhood',
  quote: async (q: QuoteRequest): Promise<Quote> => ({
    venue: 'uniswap',
    chain: q.token.chain,
    token: q.token,
    side: q.side,
    amountIn: q.amountIn,
    amountOut: '1',
    avgPrice: 300,
    gasUsd: 0.01,
    quotedAt: new Date(NOW).toISOString(),
  }),
};
const req = (over: Partial<BuyRequest> = {}): BuyRequest => ({
  asset: 'GOOGL',
  side: 'buy',
  notionalUsd: 50,
  chain: 'robinhood',
  fundingChain: 'base',
  ...over,
});

/** mockRpc, but the vault's cash on robinhood is `landed()` (what the bridge delivered so far). */
function chainRpc(landed: () => bigint, deployed = false) {
  const m = mockRpc({ deployed });
  const read = m.rpc.read;
  const rpc: BuyChain = {
    ...m.rpc,
    read: vi.fn(async (c: string, call: { functionName: string; args?: unknown[] }) =>
      c === 'robinhood' && call.functionName === 'balanceOf' && call.args?.[0] === VAULT
        ? landed()
        : read(c as never, call as never),
    ) as BuyChain['read'],
  };
  return { ...m, rpc };
}

function setup(arrive: boolean, over: Partial<BuyDeps> = {}) {
  let bridged = false;
  const { rpc, send } = chainRpc(() => (bridged && arrive ? 49_500_000n : 0n));
  const bridge = vi.fn(async () => {
    bridged = true;
    return { status: 'sent' as const, txHash: hash(77) };
  });
  const publishPending = vi.fn(async (_r: VaultDecisionRecord) => undefined);
  const { deps, execute } = buyDeps({
    rpc,
    env: allLive,
    pipeline: pipelineDeps({ venues: async () => [robinhoodVenue] }),
    bridge,
    publishPending,
    bridgeWaitMs: 0,
    sleep: async () => undefined,
    ...over,
  });
  return { deps, execute, send, bridge, publishPending };
}

describe('cross-chain funding (WP-63)', () => {
  it('pays USDC on Base, bridges to the vault on Robinhood, then buys there with what arrived', async () => {
    const a = await signAuthorization();
    const { deps, execute, send, bridge } = setup(true);
    const r = await oneClickBuy(a.from, req({ authorization: a }), deps);
    expect(r.fundingChain).toBe('base');
    expect(r.steps.vault.status).toBe('sent'); // vault on robinhood (the buy chain)
    expect(r.steps.fundingVault?.status).toBe('sent'); // same vault address on base
    expect(r.steps.fund).toMatchObject({ status: 'sent', amount: '50000000' });
    // createVault robinhood, createVault base, transferWithAuthorization on base.
    expect(send.mock.calls.map((c) => c[0])).toEqual(['robinhood', 'base', 'base']);
    expect(bridge).toHaveBeenCalledWith({
      vault: VAULT,
      from: 'base',
      to: 'robinhood',
      amount: 50_000_000n,
      live: true,
    });
    expect(r.steps.bridge).toMatchObject({ status: 'sent', from: 'base', to: 'robinhood' });
    expect(r.steps.bridge?.txUrl).toContain('/tx/');
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ chain: 'robinhood', notionalUsd: 49.5, dryRun: false }),
    );
    expect(r.status).toBeUndefined();
  });

  it('cash not landed yet: publishes a scheduler pending record and returns status bridging', async () => {
    const a = await signAuthorization();
    const { deps, execute, publishPending } = setup(false);
    const r = await oneClickBuy(a.from, req({ authorization: a }), deps);
    expect(r.status).toBe('bridging');
    expect(execute).not.toHaveBeenCalled();
    expect((r.steps.trade as { message: string }).message).toMatch(
      /\$50 is on its way to your vault on Robinhood/,
    );
    const rec = publishPending.mock.calls[0]![0];
    const googl = tokensFor('GOOGL', 'robinhood')[0]!;
    expect(rec).toMatchObject({
      vault: VAULT,
      owner: a.from,
      chain: 'robinhood',
      txHashes: [hash(77)],
      scheduler: {
        action: 'pending',
        live: true,
        asset: 'GOOGL',
        chain: 'robinhood',
        cashUsd: 49.5,
      },
    });
    expect(tokensFor('GOOGL', 'robinhood').map((t) => t.address)).toContain(rec.scheduler!.token);
    expect(googl).toBeTruthy();
  });

  it('a failed bridge stops before the trade; the cash stays in the vault on the funding chain', async () => {
    const a = await signAuthorization();
    const { deps, execute } = setup(true, {
      bridge: vi.fn(async () => ({ status: 'failed' as const, error: 'no route' })),
    });
    const r = await oneClickBuy(a.from, req({ authorization: a }), deps);
    expect(r.steps.bridge).toMatchObject({ status: 'error' });
    expect(r.steps.bridge?.message).toMatch(/stays in your vault on Base/);
    expect(execute).not.toHaveBeenCalled();
  });

  it('same chain (no fundingChain): no bridge, unchanged flow', async () => {
    const a = await signAuthorization();
    const { deps, bridge, execute } = setup(true, {
      pipeline: pipelineDeps(),
    });
    const r = await oneClickBuy(
      a.from,
      req({ authorization: a, chain: 'base', fundingChain: undefined }),
      deps,
    );
    expect(bridge).not.toHaveBeenCalled();
    expect(r.steps.bridge).toBeUndefined();
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ chain: 'base' }));
  });

  it('refuses up front: a permit instead of a signed transfer, or Arbitrum without a vault there', async () => {
    const { deps } = setup(true);
    const permit = await signPermit();
    await expect(oneClickBuy(permit.owner, req({ permit }), deps)).rejects.toMatchObject({
      code: 'cross_chain_needs_authorization',
      status: 400,
    });
    const arb = await signAuthorization(
      undefined,
      {},
      {
        name: 'USD Coin',
        version: '2',
        chainId: 42161,
        verifyingContract: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
      },
    );
    await expect(
      oneClickBuy(arb.from, req({ authorization: arb, fundingChain: 'arbitrum' }), deps),
    ).rejects.toMatchObject({ code: 'no_vault_on_funding_chain', status: 400 });
  });
});

describe('POST /v1/buy fundingChain', () => {
  it('accepts base/robinhood/arbitrum and rejects other chains', async () => {
    const { createBuyApp } = await import('../../src/api/buy');
    const { deps } = setup(true);
    const app = createBuyApp({ deps: () => deps });
    const post = (body: unknown) =>
      app.request('/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const bad = await post({
      asset: 'GOOGL',
      notionalUsd: 5,
      chain: 'robinhood',
      fundingChain: 'ethereum',
    });
    expect(bad.status).toBe(400);
    const a = await signAuthorization(undefined, { value: 5_000_000n });
    const ok = await post({
      asset: 'GOOGL',
      notionalUsd: 5,
      chain: 'robinhood',
      fundingChain: 'base',
      authorization: a,
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ fundingChain: 'base', chain: 'robinhood' });
  });
});
