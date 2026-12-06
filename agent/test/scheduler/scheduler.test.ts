/* eslint-disable @typescript-eslint/no-explicit-any -- loose fakes in tests */
import { describe, expect, it, vi } from 'vitest';
import { tokensFor, type Quote, type QuoteRequest } from '@phlux/config';
import { runScheduler, schedulerConfig, type SchedulerDeps } from '../../src/scheduler';
import { createSchedulerApp } from '../../src/api/scheduler';
import type { ExecuteRequest } from '../../src/executor';
import type { VaultDecisionRecord } from '../../src/hedera/hcs/schema';
import { toMessage } from '../../src/hedera/hcs/schema';

const VAULT = '0x23827f11B22D74e849D0835A0cB043ef2fbe7F77' as const;
const OWNER = '0x02f9be9D8844aFe421fE622025956340963E7a22' as const;
const NOW = new Date('2026-12-06T12:00:00Z');
const baseG = tokensFor('GOOGL', 'base')[0]!;
const rhG = tokensFor('GOOGL', 'robinhood').find((t) => t.issuer === 'robinhood')!;
const rhOndo = tokensFor('GOOGL', 'robinhood').find((t) => t.issuer === 'ondo')!;

/** px per token+side; shares sized so notional ≈ $3000. */
function fakes(
  px: Record<string, number>,
  opts: { held?: typeof baseG; cash?: Record<string, number> } = {},
) {
  const held = opts.held ?? baseG;
  const shares = 10;
  const amount = BigInt(shares * 10 ** held.decimals).toString();
  const published: VaultDecisionRecord[] = [];
  const trades: ExecuteRequest[] = [];
  const bridges: any[] = [];
  const deps: SchedulerDeps = {
    now: () => NOW,
    discover: async () => ({ vaults: [{ vault: VAULT, owner: OWNER }], notes: [] }),
    balances: vi.fn(async () => ({
      cash: { base: 0, robinhood: 0, arbitrum: 0, ...opts.cash },
      holdings: [{ token: held, shares, amount }],
    })),
    reference: async (asset) => ({
      asset,
      price: 300,
      source: 'chainlink',
      updatedAt: NOW.toISOString(),
      marketOpen: true,
    }),
    quote: async (req: QuoteRequest) => {
      const p = px[`${req.token.chain}/${req.token.issuer}/${req.side}`];
      if (!p) throw new Error('no route');
      return {
        venue: 'uniswap',
        chain: req.token.chain,
        token: req.token,
        side: req.side,
        amountIn: req.amountIn!,
        amountOut: '1',
        avgPrice: p,
        gasUsd: 0.01,
        quotedAt: NOW.toISOString(),
      } as Quote;
    },
    trade: vi.fn(async (req: ExecuteRequest) => {
      trades.push(req);
      const out = req.side === 'sell' ? String(Math.round(Number(req.notionalUsd) * 1e6)) : '1';
      return {
        status: req.dryRun ? 'dry_run' : 'sent',
        minOut: out,
        expectedOut: out,
        simulation: { ok: true, from: OWNER },
        ...(req.dryRun ? {} : { txHash: `0x${req.side}${trades.length}` }),
      } as any;
    }),
    bridge: vi.fn(
      async (p) => (
        bridges.push(p),
        p.live
          ? { status: 'sent' as const, txHash: '0xbridge' as const }
          : { status: 'dry_run' as const }
      ),
    ),
    history: async () =>
      published
        .filter((r) => r.scheduler)
        .map((r) => ({ ts: r.ts, scheduler: r.scheduler! }))
        .reverse(),
    publish: async (r) => void published.push(r),
  };
  return { deps, published, trades, bridges };
}

const cfg = (env: Record<string, string> = {}, dryRun = false) =>
  schedulerConfig({ POLICY_ALLOW_MARKET_CLOSED: 'true', ...env }, dryRun);

describe('scheduler', () => {
  it('holds below the threshold and still logs to HCS with numbers', async () => {
    const f = fakes({ 'base/coinbase/sell': 300, 'robinhood/robinhood/buy': 299.5 });
    const r = await runScheduler(cfg(), f.deps);
    expect(r.vaults[0]!.decision).toBe('hold');
    expect(r.vaults[0]!.numbers?.netBps).toBeLessThan(100);
    expect(f.trades).toHaveLength(0);
    expect(f.published).toHaveLength(1);
    const msg = toMessage(f.published[0]!) as any;
    expect(msg).toMatchObject({
      vault: VAULT,
      owner: OWNER,
      decision: 'wait',
      scheduler: { action: 'hold' },
    });
  });

  it('same-chain relocation sells then buys', async () => {
    const f = fakes({ 'robinhood/robinhood/sell': 300, 'robinhood/ondo/buy': 290 }, { held: rhG });
    const r = await runScheduler(cfg(), f.deps);
    expect(r.vaults[0]!.decision).toBe('relocate');
    expect(f.trades.map((t) => [t.side, t.token!.address])).toEqual([
      ['sell', rhG.address],
      ['buy', rhOndo.address],
    ]);
    expect(f.trades.every((t) => t.dryRun === false)).toBe(true);
    expect(f.bridges).toHaveLength(0);
    expect(r.vaults[0]!.txs).toHaveLength(2);
    expect(r.actions).toBe(1);
  });

  it('cross-chain: sell + bridge + pending log, then a later run buys when cash arrives', async () => {
    const f = fakes({ 'base/coinbase/sell': 300, 'robinhood/robinhood/buy': 290 });
    const r1 = await runScheduler(cfg(), f.deps);
    expect(r1.vaults[0]!.decision).toBe('pending');
    expect(f.trades.map((t) => t.side)).toEqual(['sell']);
    expect(f.bridges[0]).toMatchObject({ vault: VAULT, from: 'base', to: 'robinhood', live: true });
    const pending = f.published[0]!.scheduler!;
    expect(pending).toMatchObject({ action: 'pending', chain: 'robinhood', token: rhG.address });
    expect(f.published[0]!.txHashes).toEqual(['0xsell1', '0xbridge']);

    // Cash not there yet: still pending, no trade.
    const r2 = await runScheduler(cfg(), f.deps);
    expect(r2.vaults[0]!.decision).toBe('pending');
    expect(f.trades).toHaveLength(1);

    // Cash arrived (≥95%): buy on Robinhood and log done.
    (f.deps.balances as any).mockResolvedValue({
      cash: { base: 0, robinhood: pending.cashUsd! * 0.97, arbitrum: 0 },
      holdings: [],
    });
    const r3 = await runScheduler(cfg(), f.deps);
    expect(r3.vaults[0]!.decision).toBe('done');
    expect(f.trades[1]).toMatchObject({ side: 'buy', chain: 'robinhood', dryRun: false });
    expect(f.published.at(-1)!.scheduler).toMatchObject({ action: 'done', ref: pending.ref });

    // Closed: next run evaluates normally again.
    const r4 = await runScheduler(cfg(), f.deps);
    expect(r4.vaults[0]!.decision).toBe('hold');
  });

  it('expires a pending relocation after 6h', async () => {
    const f = fakes({});
    f.deps.history = async () => [
      {
        ts: '2026-12-06T05:00:00.000Z',
        scheduler: {
          action: 'pending',
          live: true,
          asset: 'GOOGL',
          chain: 'robinhood',
          token: rhG.address as any,
          cashUsd: 100,
          ref: 'x',
        },
      },
    ];
    const r = await runScheduler(cfg(), f.deps);
    expect(r.vaults[0]!.decision).toBe('expired');
    expect(f.trades).toHaveLength(0);
  });

  it('REBALANCE_LIVE=false (or dryRun) plans only: no sends', async () => {
    for (const c of [cfg({ REBALANCE_LIVE: 'false' }), cfg({}, true)]) {
      const f = fakes({ 'base/coinbase/sell': 300, 'robinhood/robinhood/buy': 290 });
      const r = await runScheduler(c, f.deps);
      expect(r.live).toBe(false);
      expect(r.vaults[0]!.decision).toBe('relocate');
      expect(f.trades.every((t) => t.dryRun === true)).toBe(true);
      expect(f.bridges).toHaveLength(0);
      expect(r.vaults[0]!.txs).toEqual([]);
      expect(r.vaults[0]!.reasons.join(' ')).toMatch(/plan: then buy/);
    }
  });

  it('one bad vault does not stop the run; caps actions at 3', async () => {
    const f = fakes({ 'robinhood/robinhood/sell': 300, 'robinhood/ondo/buy': 290 }, { held: rhG });
    const vaults = Array.from({ length: 5 }, (_, i) => ({
      vault: `0x${String(i + 1).repeat(40)}` as any,
    }));
    f.deps.discover = async () => ({ vaults: [{ vault: VAULT }, ...vaults], notes: [] });
    const ok = f.deps.balances;
    f.deps.balances = vi.fn(async (v) => {
      if (v === VAULT) throw new Error('rpc down');
      return ok(v);
    });
    const r = await runScheduler(cfg(), f.deps);
    expect(r.vaults).toHaveLength(6);
    expect(r.vaults[0]!.errors[0]).toMatch(/rpc down/);
    expect(r.actions).toBe(3);
    expect(r.vaults.filter((v) => v.decision === 'relocate')).toHaveLength(3);
  });
});

describe('POST /admin/scheduler/run', () => {
  const app = (deps?: SchedulerDeps) =>
    createSchedulerApp({
      env: () => ({ ADMIN_TOKEN: 's3cret', POLICY_ALLOW_MARKET_CLOSED: 'true' }),
      deps: () => deps ?? fakes({}).deps,
    });
  const post = (a: ReturnType<typeof app>, auth?: string, body: unknown = {}) =>
    a.request('/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
      body: JSON.stringify(body),
    });

  it('requires the admin token', async () => {
    expect((await post(app())).status).toBe(401);
    expect((await post(app(), 'Bearer nope')).status).toBe(401);
    const noToken = createSchedulerApp({ env: () => ({}), deps: () => fakes({}).deps });
    expect((await post(noToken, 'Bearer s3cret')).status).toBe(403);
  });

  it('runs with a valid token and honours dryRun + vault', async () => {
    const f = fakes({ 'base/coinbase/sell': 300, 'robinhood/robinhood/buy': 290 });
    const res = await post(app(f.deps), 'Bearer s3cret', {
      dryRun: true,
      vault: VAULT.toLowerCase(),
    });
    expect(res.status).toBe(200);
    const j = (await res.json()) as any;
    expect(j.live).toBe(false);
    expect(j.vaults[0].vault).toBe(VAULT);
    expect((await post(app(), 'Bearer s3cret', { vault: 'nope' })).status).toBe(400);
  });
});
