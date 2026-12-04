// Convention-based plugin discovery: no central list to edit.
//   src/venues/<name>/index.ts     exports `venue: Venue`
//   src/reference/<name>/index.ts  exports `reference: ReferenceSource`
//   src/api/<name>/index.ts        exports `route: ApiRoute`
// Adding a plugin = adding a folder. Folders whose index has no such export (stubs) are skipped.
// Default roots come from registry.generated.ts (static imports, written by
// scripts/gen-registry.ts) so bundled deploys (Vercel) work; an explicit root is scanned at runtime.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Venue } from '@phlux/config';
import type { ApiRoute, ReferenceSource } from './types.local';
import { logger } from './logger';
import * as generated from './registry.generated';

type PluginModules = Record<string, Record<string, unknown>>;

/** Collect the named export from each plugin module; stubs without it are skipped. */
export function collect<T>(
  mods: PluginModules,
  exportName: string,
  isValid: (x: unknown) => x is T,
  where = 'generated registry',
): T[] {
  const found: T[] = [];
  for (const name of Object.keys(mods).sort()) {
    const value = mods[name]?.[exportName];
    if (value === undefined) {
      logger.debug({ plugin: name, where }, `no \`${exportName}\` export; skipped`);
    } else if (isValid(value)) {
      found.push(value);
    } else {
      throw new Error(`${where}/${name}: \`${exportName}\` export has the wrong shape`);
    }
  }
  return found;
}

/** Runtime scan: import `<root>/<dir>/index.{ts,js}` for each subfolder (tests, local tools). */
export async function discover<T>(
  root: string,
  exportName: string,
  isValid: (x: unknown) => x is T,
): Promise<T[]> {
  if (!existsSync(root)) return [];
  const mods: PluginModules = {};
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
    .map((d) => d.name);
  for (const name of dirs) {
    const index = ['index.ts', 'index.js'].map((f) => join(root, name, f)).find(existsSync);
    if (index) mods[name] = (await import(pathToFileURL(index).href)) as Record<string, unknown>;
  }
  return collect(mods, exportName, isValid, root);
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;

export const isVenue = (x: unknown): x is Venue =>
  isObj(x) &&
  typeof x.kind === 'string' &&
  typeof x.supports === 'function' &&
  typeof x.quote === 'function';

export const isReferenceSource = (x: unknown): x is ReferenceSource =>
  isObj(x) &&
  typeof x.id === 'string' &&
  typeof x.available === 'function' &&
  typeof x.price === 'function';

export const isApiRoute = (x: unknown): x is ApiRoute =>
  isObj(x) && typeof x.basePath === 'string' && isObj(x.app) && typeof x.app.fetch === 'function';

/** Explicit root => runtime scan; otherwise the build-time registry. */
const load = <T>(
  root: string | undefined,
  mods: PluginModules,
  exportName: string,
  isValid: (x: unknown) => x is T,
): Promise<T[]> =>
  root ? discover(root, exportName, isValid) : Promise.resolve(collect(mods, exportName, isValid));

export const loadVenues = (root?: string) => load(root, generated.venues, 'venue', isVenue);
export const loadReferenceSources = (root?: string) =>
  load(root, generated.reference, 'reference', isReferenceSource);
export const loadApiRoutes = (root?: string) => load(root, generated.api, 'route', isApiRoute);
