// Convention-based plugin discovery: no central list to edit.
//   src/venues/<name>/index.ts     exports `venue: Venue`
//   src/reference/<name>/index.ts  exports `reference: ReferenceSource`
//   src/api/<name>/index.ts        exports `route: ApiRoute`
// Adding a plugin = adding a folder. Folders whose index has no such export (stubs) are skipped.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Venue } from '@phlux/config';
import type { ApiRoute, ReferenceSource } from './types.local';
import { logger } from './logger';

const SRC = fileURLToPath(new URL('.', import.meta.url));

/** Import `<root>/<dir>/index.{ts,js}` for each subfolder and collect the named export. */
export async function discover<T>(
  root: string,
  exportName: string,
  isValid: (x: unknown) => x is T,
): Promise<T[]> {
  if (!existsSync(root)) return [];
  const found: T[] = [];
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
    .map((d) => d.name)
    .sort();
  for (const name of dirs) {
    const index = ['index.ts', 'index.js'].map((f) => join(root, name, f)).find(existsSync);
    if (!index) continue;
    const mod = (await import(pathToFileURL(index).href)) as Record<string, unknown>;
    const value = mod[exportName];
    if (value === undefined) {
      logger.debug({ plugin: name, root }, `no \`${exportName}\` export; skipped`);
    } else if (isValid(value)) {
      found.push(value);
    } else {
      throw new Error(`${index}: \`${exportName}\` export has the wrong shape`);
    }
  }
  return found;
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

export const loadVenues = (root = join(SRC, 'venues')) => discover(root, 'venue', isVenue);
export const loadReferenceSources = (root = join(SRC, 'reference')) =>
  discover(root, 'reference', isReferenceSource);
export const loadApiRoutes = (root = join(SRC, 'api')) => discover(root, 'route', isApiRoute);
