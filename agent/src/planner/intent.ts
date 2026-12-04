// Intent: natural language -> { action, asset, side, notionalUsd, urgency }.
// The LLM only extracts fields; the asset is always resolved here against @phlux/config.
import { ASSETS, type Asset, type Side } from '@phlux/config';
import { z } from 'zod';

export type Action = 'quote' | 'buy' | 'sell' | 'status';
export type Urgency = 'low' | 'normal' | 'high';

export interface Intent {
  action: Action;
  /** Ticker from @phlux/config ASSETS; null only for `status`. */
  asset: string | null;
  side: Side;
  notionalUsd: number;
  urgency?: Urgency;
}

/** Used when the message names no amount (quotes only; nothing is executed). */
export const DEFAULT_NOTIONAL_USD = 100;

export class UnknownAssetError extends Error {
  constructor(
    readonly query: string,
    readonly supported: string[],
  ) {
    super(`unknown asset "${query}"; supported: ${supported.join(', ')}`);
    this.name = 'UnknownAssetError';
  }
}

/** Common names the registry's `name` field doesn't cover (applied only if the ticker exists). */
const EXTRA_ALIASES: Record<string, string[]> = { GOOGL: ['google', 'goog'] };

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** alias (normalised) -> ticker: symbol, full name, first word of name, extras. */
export function aliasTable(assets: readonly Asset[] = ASSETS): Map<string, string> {
  const t = new Map<string, string>();
  for (const a of assets) {
    const names = [a.symbol, a.name, a.name.split(/\s+/)[0]!, ...(EXTRA_ALIASES[a.symbol] ?? [])];
    for (const n of names) if (norm(n)) t.set(norm(n), a.symbol);
  }
  return t;
}

/** Resolve a ticker or company name; throws UnknownAssetError. */
export function resolveAsset(query: string, assets: readonly Asset[] = ASSETS): string {
  const hit = aliasTable(assets).get(norm(query));
  if (hit) return hit;
  throw new UnknownAssetError(
    query,
    assets.map((a) => a.symbol),
  );
}

/** Find the first known asset mentioned anywhere in free text (longest alias wins). */
export function findAsset(text: string, assets: readonly Asset[] = ASSETS): string | null {
  const padded = ` ${norm(text)} `;
  const aliases = [...aliasTable(assets)].sort((a, b) => b[0].length - a[0].length);
  return aliases.find(([alias]) => padded.includes(` ${alias} `))?.[1] ?? null;
}

/** What the LLM returns (strict structured output: every field present, nullable if unknown). */
export const llmIntentSchema = z.object({
  action: z.enum(['quote', 'buy', 'sell', 'status']),
  asset: z
    .string()
    .nullable()
    .describe('Ticker if it matches a supported asset, else the name as written'),
  side: z.enum(['buy', 'sell']).nullable(),
  notionalUsd: z.number().nullable().describe('Order size in USD'),
  urgency: z.enum(['low', 'normal', 'high']).nullable(),
});
export type LlmIntent = z.infer<typeof llmIntentSchema>;

/** Validate and normalise raw fields (from the LLM or the regex parser) into an Intent. */
export function toIntent(raw: LlmIntent, text: string): Intent {
  const side: Side =
    raw.action === 'sell' ? 'sell' : raw.action === 'buy' ? 'buy' : (raw.side ?? 'buy');
  const notionalUsd =
    raw.notionalUsd && Number.isFinite(raw.notionalUsd) && raw.notionalUsd > 0
      ? raw.notionalUsd
      : DEFAULT_NOTIONAL_USD;
  let asset: string | null = null;
  if (raw.asset) asset = resolveAsset(raw.asset);
  else if (raw.action !== 'status') {
    asset = findAsset(text);
    if (!asset)
      throw new UnknownAssetError(
        text,
        ASSETS.map((a) => a.symbol),
      );
  }
  return {
    action: raw.action,
    asset,
    side,
    notionalUsd,
    ...(raw.urgency ? { urgency: raw.urgency } : {}),
  };
}

/** Deterministic parser: "buy $50 of google", "quote 25 usd tesla", "sell $10 NVDA now". */
export function fallbackParse(text: string): Intent {
  const t = text.toLowerCase();
  const action: Action = /\b(buy|purchase|get)\b/.test(t)
    ? 'buy'
    : /\bsell\b/.test(t)
      ? 'sell'
      : /\bstatus\b/.test(t)
        ? 'status'
        : 'quote';
  const amount =
    t.match(/\$\s*(\d[\d,]*(?:\.\d+)?)/) ??
    t.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:usd|usdc|dollars?|bucks)\b/);
  const urgency: Urgency | null = /\b(now|asap|urgent(?:ly)?|immediately)\b/.test(t)
    ? 'high'
    : /\b(whenever|no rush|patient(?:ly)?)\b/.test(t)
      ? 'low'
      : null;
  const asset = findAsset(t.replace(/\$\s*\d[\d,.]*/g, ' '));
  if (!asset && action !== 'status') {
    throw new UnknownAssetError(
      text,
      ASSETS.map((a) => a.symbol),
    );
  }
  return toIntent(
    {
      action,
      asset,
      side: /\bsell\b/.test(t) ? 'sell' : null,
      notionalUsd: amount ? Number(amount[1]!.replace(/,/g, '')) : null,
      urgency,
    },
    text,
  );
}
