// Wire format of HCS log messages. Every message is one JSON object with a `kind` discriminator:
//   kind 'decision' → DecisionRecord v1 fields (ARCHITECTURE §2.3) plus `kind`
//   kind 'ledger'   → x402 revenue/cost entry (Hedera "Most Profitable Agent" bounty)
// DecisionRecord itself (config/src/types.ts) stays unchanged; `kind` only exists on the wire.
import { z } from 'zod';
import type { ChainKey, DecisionRecord, VenueKind } from '@phlux/config';

const chain = z.enum([
  'ethereum',
  'base',
  'robinhood',
  'arbitrum',
  'hedera',
  'solana',
] satisfies ChainKey[]);
const venue = z.enum(['uniswap', 'sodax', 'aerodrome', 'jupiter'] satisfies VenueKind[]);

export const decisionRecordSchema = z.object({
  v: z.literal(1),
  agent: z.string().min(1),
  ts: z.iso.datetime(),
  intent: z.string(),
  reference: z.object({ src: z.string(), px: z.number(), marketOpen: z.boolean().nullable() }),
  quotes: z.array(
    z.object({ chain, venue, px: z.number(), gasUsd: z.number(), effective: z.number() }),
  ),
  decision: z.enum(['execute', 'wait', 'escalate', 'reject']),
  chain: chain.optional(),
  reasoning: z.string(),
  txHashes: z.array(z.string()),
}) satisfies z.ZodType<DecisionRecord>;

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'expected a 0x address');

/**
 * Optional wire-only fields tying a decision to one user's vault (WP-39). Both are optional so
 * messages published before they existed still parse.
 */
export const decisionVaultFields = { owner: address.optional(), vault: address.optional() };

/**
 * Optional wire-only scheduler context (WP-56): the fund manager's per-vault action and its numbers.
 * `ref` links a cross-chain relocation's pending / done / expired records. Old messages still parse.
 */
export const schedulerFieldsSchema = z.object({
  action: z.enum(['hold', 'relocate', 'rebalance', 'pending', 'done', 'expired']),
  live: z.boolean(),
  asset: z.string().optional(),
  chain: chain.optional(),
  token: address.optional(),
  cashUsd: z.number().optional(),
  ref: z.string().optional(),
  grossUsd: z.number().optional(),
  costUsd: z.number().optional(),
  netUsd: z.number().optional(),
  netBps: z.number().optional(),
  minBps: z.number().optional(),
  minUsd: z.number().optional(),
});
export type SchedulerFields = z.infer<typeof schedulerFieldsSchema>;

export const decisionMessageSchema = decisionRecordSchema.extend({
  kind: z.literal('decision'),
  ...decisionVaultFields,
  scheduler: schedulerFieldsSchema.optional(),
});

/** A DecisionRecord plus the optional owner/vault it was made for. */
export type VaultDecisionRecord = DecisionRecord & {
  owner?: `0x${string}`;
  vault?: `0x${string}`;
  scheduler?: SchedulerFields;
};

export const ledgerEntrySchema = z.object({
  v: z.literal(1),
  kind: z.literal('ledger'),
  ts: z.iso.datetime(),
  type: z.enum(['revenue', 'cost']),
  /** Decimal string in whole token units (no floats for money). */
  amount: z.string().regex(/^\d+(\.\d+)?$/, 'expected a non-negative decimal string'),
  token: z.string().min(1),
  counterparty: z.string().min(1),
  /** Payment tx id / API request id this entry accounts for. */
  ref: z.string().min(1),
});

export const hcsMessageSchema = z.discriminatedUnion('kind', [
  decisionMessageSchema,
  ledgerEntrySchema,
]);

export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;
export type HcsMessage = z.infer<typeof hcsMessageSchema>;
/** What `publish` accepts: a bare DecisionRecord gets `kind: 'decision'` added. */
export type PublishInput = VaultDecisionRecord | HcsMessage;

/** One HCS chunk carries at most 1024 bytes; the SDK splits larger messages. */
export const CHUNK_BYTES = 1024;
/** Default cap: 4 chunks. Keeps fees and mirror reassembly predictable. */
export const DEFAULT_MAX_BYTES = 4 * CHUNK_BYTES;
export const TRUNCATION_MARKER = '…[truncated]';

export function toMessage(input: PublishInput): HcsMessage {
  const withKind = 'kind' in input ? input : { ...input, kind: 'decision' as const };
  return hcsMessageSchema.parse(withKind);
}

const utf8 = new TextEncoder();
const byteLen = (s: string) => utf8.encode(s).length;

/**
 * Validate and JSON-encode. If a decision is over `maxBytes`, `reasoning` is cut (on a code-point
 * boundary) and ends with TRUNCATION_MARKER. Throws if it still does not fit.
 */
export function encodeMessage(
  input: PublishInput,
  maxBytes = DEFAULT_MAX_BYTES,
): { message: HcsMessage; bytes: Uint8Array; truncated: boolean } {
  const message = toMessage(input);
  let json = JSON.stringify(message);
  let truncated = false;
  const over = byteLen(json) - maxBytes;
  if (over > 0 && message.kind === 'decision') {
    // JSON escaping can make the reasoning cost more bytes than its UTF-8 length, so measure encoded.
    const encodedReasoning = byteLen(JSON.stringify(message.reasoning)) - 2;
    let budget = encodedReasoning - over - byteLen(TRUNCATION_MARKER);
    const chars = Array.from(message.reasoning);
    while (budget > 0) {
      let kept = '';
      let used = 0;
      for (const c of chars) {
        const n = byteLen(JSON.stringify(c)) - 2;
        if (used + n > budget) break;
        kept += c;
        used += n;
      }
      json = JSON.stringify({ ...message, reasoning: kept + TRUNCATION_MARKER });
      if (byteLen(json) <= maxBytes) break;
      budget -= byteLen(json) - maxBytes;
    }
    truncated = true;
  }
  const bytes = utf8.encode(json);
  if (bytes.length > maxBytes) {
    throw new Error(`HCS message is ${bytes.length} bytes, over the ${maxBytes}-byte cap`);
  }
  return { message: JSON.parse(json) as HcsMessage, bytes, truncated };
}
