import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ensureHederaPosition,
  resetHederaPosition,
  type HederaPositionDeps,
} from '../../src/scheduler/hedera-position';
import type { ActionDeps } from '../../src/orders/hedera-action';

const VARS = { HEDERA_ACCOUNT_ID: '0.0.10977024', HEDERA_PRIVATE_KEY: '0xabc' };
const now = () => new Date('2026-12-06T13:00:00Z');

function deps(balance: number, action: Partial<ActionDeps> = {}): HederaPositionDeps {
  return {
    balance: vi.fn(async () => balance),
    action: () => action as ActionDeps,
    now,
  };
}

describe('ensureHederaPosition', () => {
  beforeEach(() => resetHederaPosition());

  it('skips when the kill switch is set', async () => {
    const r = await ensureHederaPosition({ ...VARS, HEDERA_ACTION_LIVE: 'false' }, deps(0));
    expect(r).toEqual({ status: 'skipped', reason: 'HEDERA_ACTION_LIVE=false' });
  });

  it('skips without Hedera credentials', async () => {
    const r = await ensureHederaPosition({}, deps(0));
    expect(r.status).toBe('skipped');
  });

  it('skips once the agent already holds the token (runs once, not every 15 min)', async () => {
    const d = deps(1234);
    const r = await ensureHederaPosition(VARS, d);
    expect(r).toEqual({ status: 'skipped', reason: 'already holds GOOGL on Hedera' });
    expect(d.balance).toHaveBeenCalledWith('0.0.10977024', expect.any(String), 'mainnet');
  });

  it('runs the Hedera action when it holds none, at most once per day per instance', async () => {
    const quote = vi.fn(async () => {
      throw new Error('pipeline called');
    });
    const d = deps(0, { quote });
    await expect(ensureHederaPosition(VARS, d)).rejects.toThrow('pipeline called');
    expect(quote).toHaveBeenCalledWith('GOOGL', 3);
    const again = await ensureHederaPosition(VARS, d);
    expect(again).toEqual({ status: 'skipped', reason: 'already attempted today' });
  });
});

describe('ensureHederaPosition catch-up log', () => {
  beforeEach(() => resetHederaPosition());
  const V = { ...VARS, HCS_TOPIC_ID: '0.0.10978123' };

  it('holds the token but no HCS record: publishes one record with the real tx ids', async () => {
    const publish = vi.fn(async () => ({ sequenceNumber: 96 }));
    const d: HederaPositionDeps = {
      balance: async () => 1040115,
      logged: async () => false,
      positionTxs: async () => ['0.0.1-1-1', '0.0.2-2-2'],
      action: () =>
        ({
          quote: async () => ({ pipeline: {} }),
          record: () => ({ intent: 'x', decision: 'wait', txHashes: [] }),
          publish,
        }) as unknown as ActionDeps,
      now,
    };
    const r = await ensureHederaPosition(V, d);
    expect(r).toMatchObject({ status: 'skipped' });
    expect((r as { reason: string }).reason).toContain('logged position to HCS #96');
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: 'hedera position GOOGL',
        decision: 'execute',
        chain: 'hedera',
        txHashes: ['0.0.1-1-1', '0.0.2-2-2'],
      }),
    );
  });

  it('already logged: just skips', async () => {
    const d: HederaPositionDeps = { ...deps(5), logged: async () => true, positionTxs: async () => [] };
    expect(await ensureHederaPosition(V, d)).toEqual({
      status: 'skipped',
      reason: 'already holds GOOGL on Hedera',
    });
  });
});
