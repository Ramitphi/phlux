// Pyth Hermes reference source (WP-13a). Unavailable until PYTH_API_KEY is set; never throws.
import { HermesClient } from '@pythnetwork/hermes-client';
import type { ReferencePrice } from '@phlux/config';
import type { ReferenceSource } from '../../types.local';
import { logger } from '../../logger';
import { HERMES_URL, PYTH_IDS } from './data';

/** Hermes parsed price: integers as strings, value = price * 10^expo. */
export interface PythParsed {
  id: string;
  price: { price: string; conf: string; expo: number; publish_time: number };
}

export type FetchLatest = (ids: string[]) => Promise<PythParsed[]>;

export interface PythPrice extends ReferencePrice {
  /** 1-sigma confidence, same units as `price`. */
  conf: number;
}

/** A regular-session feed older than this is treated as closed. */
const OPEN_MAX_AGE_SEC = 120;

const scale = (v: string, expo: number) =>
  expo < 0 ? Number(v) / 10 ** -expo : Number(v) * 10 ** expo;
const strip0x = (id: string) => id.toLowerCase().replace(/^0x/, '');

function hermesFetcher(apiKey: string): FetchLatest {
  const client = new HermesClient(HERMES_URL, { headers: { Authorization: `Bearer ${apiKey}` } });
  return async (ids) => (await client.getLatestPriceUpdates(ids, { parsed: true })).parsed ?? [];
}

export interface PythOptions {
  apiKey?: string;
  fetchLatest?: FetchLatest;
  now?: () => Date;
}

export function createPythReference(opts: PythOptions = {}): ReferenceSource {
  const apiKey = () => (opts.apiKey ?? process.env.PYTH_API_KEY)?.trim() || undefined;
  const now = opts.now ?? (() => new Date());
  let fetcher = opts.fetchLatest;

  return {
    id: 'pyth',
    available: () => apiKey() !== undefined,
    async price(asset) {
      const ids = PYTH_IDS[asset.toUpperCase()];
      const key = apiKey();
      if (!ids || !key) return null;
      try {
        fetcher ??= hermesFetcher(key);
        const parsed = await fetcher([ids.regular, ids.allDay]);
        const byId = new Map(parsed.map((p) => [strip0x(p.id), p.price]));
        const regular = byId.get(strip0x(ids.regular));
        const allDay = byId.get(strip0x(ids.allDay));
        const nowSec = Math.floor(now().getTime() / 1000);
        const open = regular !== undefined && nowSec - regular.publish_time <= OPEN_MAX_AGE_SEC;
        const p = open ? regular : (allDay ?? regular);
        if (!p || Number(p.price) <= 0) return null;
        const out: PythPrice = {
          asset: asset.toUpperCase(),
          price: scale(p.price, p.expo),
          conf: scale(p.conf, p.expo),
          source: 'pyth',
          updatedAt: new Date(p.publish_time * 1000).toISOString(),
          marketOpen: regular === undefined ? null : open,
        };
        return out;
      } catch (err) {
        logger.warn({ err, asset }, 'pyth read failed');
        return null;
      }
    },
  };
}

export const reference: ReferenceSource = createPythReference();
