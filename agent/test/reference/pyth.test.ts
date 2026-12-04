import { describe, expect, it, vi } from 'vitest';
import { createPythReference, type PythParsed } from '../../src/reference/pyth';
import { PYTH_IDS } from '../../src/reference/pyth/data';

const NOW = new Date('2026-12-02T17:00:00Z');
const nowSec = NOW.getTime() / 1000;
const parsed = (id: string, price: string, age: number): PythParsed => ({
  id: id.slice(2),
  price: { price, conf: '12345', expo: -5, publish_time: nowSec - age },
});

describe('pyth reference', () => {
  it('is unavailable without a key and returns null without fetching', async () => {
    const fetchLatest = vi.fn();
    const src = createPythReference({ apiKey: '', fetchLatest });
    expect(src.available()).toBe(false);
    await expect(src.price('GOOGL')).resolves.toBeNull();
    expect(fetchLatest).not.toHaveBeenCalled();
  });

  it('applies expo to price and conf; uses the regular feed when fresh', async () => {
    const { regular, allDay } = PYTH_IDS.GOOGL!;
    const fetchLatest = vi.fn(async () => [
      parsed(regular, '28900000', 5),
      parsed(allDay, '28800000', 1),
    ]);
    const src = createPythReference({ apiKey: 'k', fetchLatest, now: () => NOW });
    expect(src.available()).toBe(true);
    const p = await src.price('GOOGL');
    expect(p).toMatchObject({ price: 289, conf: 0.12345, source: 'pyth', marketOpen: true });
  });

  it('falls back to the 24/7 feed when the regular one is stale, and swallows errors', async () => {
    const { regular, allDay } = PYTH_IDS.GOOGL!;
    const stale = createPythReference({
      apiKey: 'k',
      now: () => NOW,
      fetchLatest: async () => [parsed(regular, '28900000', 3600), parsed(allDay, '28800000', 1)],
    });
    expect(await stale.price('GOOGL')).toMatchObject({ price: 288, marketOpen: false });
    const broken = createPythReference({
      apiKey: 'k',
      fetchLatest: async () => Promise.reject(new Error('401')),
    });
    await expect(broken.price('GOOGL')).resolves.toBeNull();
  });
});
