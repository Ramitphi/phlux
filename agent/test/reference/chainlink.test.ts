import { describe, expect, it, vi } from 'vitest';
import { createChainlinkReference, type FeedReader } from '../../src/reference/chainlink';
import { in24x5Session } from '../../src/reference/chainlink/session';

// 2026-12-02 is a Wednesday; 2026-12-05 a Saturday. ET = UTC-5 in December.
const WED_NOON_ET = new Date('2026-12-02T17:00:00Z');
const SAT_NOON_ET = new Date('2026-12-05T17:00:00Z');
const sec = (d: Date) => BigInt(Math.floor(d.getTime() / 1000));

/** Mock viem client: per-address `[answer, updatedAt]`, 8 decimals; unknown addresses throw. */
function mockReader(rounds: Record<string, [bigint, bigint]>): FeedReader {
  return {
    readContract: vi.fn(async ({ address, functionName }) => {
      const r = rounds[address];
      if (!r) throw new Error(`no mock for ${address}`);
      return functionName === 'decimals' ? 8 : [1n, r[0], 0n, r[1], 1n];
    }),
  };
}

const BASE_247 = '0xdD9b9EC942477AA672a15adF91AC5089BD86cD85';
const BASE_245 = '0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2';

describe('chainlink reference', () => {
  it('prefers the Base 24/7 feed and scales by decimals (fresh, weekday => open)', async () => {
    const base = mockReader({ [BASE_247]: [28_903_275_856n, sec(WED_NOON_ET) - 60n] });
    const src = createChainlinkReference({ readers: { base }, now: () => WED_NOON_ET });
    const p = await src.price('googl');
    expect(p).toMatchObject({
      asset: 'GOOGL',
      source: 'chainlink',
      price: 289.03275856,
      marketOpen: true,
    });
    expect(p?.updatedAt).toBe(new Date((Number(sec(WED_NOON_ET)) - 60) * 1000).toISOString());
  });

  it('stale beyond heartbeat in session => marketOpen null', async () => {
    const base = mockReader({ [BASE_247]: [10_000_000_000n, sec(WED_NOON_ET) - 90_000n] });
    const src = createChainlinkReference({ readers: { base }, now: () => WED_NOON_ET });
    expect((await src.price('GOOGL'))?.marketOpen).toBeNull();
  });

  it('weekend 24/5 feed => marketOpen false', async () => {
    // 24/7 read fails -> falls back to the 24/5 Coinbase feed, last updated Fri 19:59 ET.
    const base = mockReader({
      [BASE_245]: [10_000_000_000n, sec(new Date('2026-12-05T00:59:00Z'))],
    });
    const src = createChainlinkReference({ readers: { base }, now: () => SAT_NOON_ET });
    const p = await src.price('GOOGL');
    expect(p).toMatchObject({ price: 100, marketOpen: false });
  });

  it('rejects non-positive answers and returns null with no feed', async () => {
    const base = mockReader({
      [BASE_247]: [0n, sec(WED_NOON_ET)],
      [BASE_245]: [-1n, sec(WED_NOON_ET)],
    });
    const ethereum = mockReader({});
    const src = createChainlinkReference({ readers: { base, ethereum }, now: () => WED_NOON_ET });
    expect(await src.price('GOOGL')).toBeNull();
    expect(await src.price('MSFT')).toBeNull();
  });

  it('24/5 session boundaries (ET)', () => {
    expect(in24x5Session(new Date('2026-12-05T00:59:00Z'))).toBe(true); // Fri 19:59
    expect(in24x5Session(new Date('2026-12-05T01:00:00Z'))).toBe(false); // Fri 20:00
    expect(in24x5Session(new Date('2026-12-07T00:59:00Z'))).toBe(false); // Sun 19:59
    expect(in24x5Session(new Date('2026-12-07T01:00:00Z'))).toBe(true); // Sun 20:00
  });
});
