import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateRegistry } from '../scripts/gen-registry';
import {
  collect,
  isApiRoute,
  isVenue,
  loadApiRoutes,
  loadReferenceSources,
  loadVenues,
} from '../src/registry';

type PluginModules = Record<string, Record<string, unknown>>;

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
    await expect(loadVenues()).resolves.toBeInstanceOf(Array);
    await expect(loadReferenceSources()).resolves.toBeInstanceOf(Array);
  });
});

describe('generated registry (scripts/gen-registry.ts)', () => {
  it('emits static imports for fixture plugin folders, skipping non-plugins', async () => {
    const out = generateRegistry(fixtures(''), fixtures('registry.generated.ts'));
    const src = readFileSync(out, 'utf8');
    expect(src).toContain("import * as venues_fake from './venues/fake/index';");
    const mods = (await import(pathToFileURL(out).href)) as Record<string, PluginModules>;
    expect(Object.keys(mods.venues ?? {})).toEqual(['empty', 'fake']);
    expect(collect(mods.venues ?? {}, 'venue', isVenue).map((v) => v.kind)).toEqual(['uniswap']);
    expect(collect(mods.api ?? {}, 'route', isApiRoute).map((r) => r.basePath)).toEqual(['/echo']);
  });

  it('rejects a wrong-shaped export', () => {
    expect(() => collect({ bad: { venue: { kind: 1 } } }, 'venue', isVenue)).toThrow(/wrong shape/);
  });
});
