import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadApiRoutes, loadReferenceSources, loadVenues } from '../src/registry';

const fixtures = (p: string) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));

describe('registry', () => {
  it('discovers venue folders and skips stubs without a `venue` export', async () => {
    const venues = await loadVenues(fixtures('venues'));
    expect(venues).toHaveLength(1);
    expect(venues[0]?.kind).toBe('uniswap');
    expect(venues[0]?.supports('base')).toBe(true);
  });

  it('discovers reference sources and api routes', async () => {
    expect((await loadReferenceSources(fixtures('reference'))).map((r) => r.id)).toEqual(['fake']);
    expect((await loadApiRoutes(fixtures('api'))).map((r) => r.basePath)).toEqual(['/echo']);
  });

  it('returns [] for a missing root, and the real src stubs load cleanly', async () => {
    expect(await loadVenues(fixtures('nope'))).toEqual([]);
    await expect(loadVenues()).resolves.toEqual([]);
    expect((await loadReferenceSources()).map((r) => r.id)).toEqual(['chainlink', 'pyth']);
  });
});
