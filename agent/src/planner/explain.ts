// Grounded explanations: the LLM sees only FACTS, and any number it writes that is not in FACTS
// makes us discard its text and use the pipeline's deterministic reasoning instead.
import type { PipelineResponse } from '../pipeline';

const round = (x: number | null | undefined, dp: number) =>
  x === null || x === undefined ? null : Math.round(x * 10 ** dp) / 10 ** dp;

/** The numbers and labels the LLM may use, rounded for prose. Top 3 venues keep the prompt small. */
export function factsFor(r: PipelineResponse) {
  return {
    source: r.source,
    order: { side: r.side, asset: r.asset, notionalUsd: r.notionalUsd },
    reference: r.reference && {
      ...r.reference,
      price: round(r.reference.price, 2),
      ...(r.reference.divergenceBps !== undefined
        ? { divergenceBps: round(r.reference.divergenceBps, 1) }
        : {}),
    },
    venues: r.ranked.slice(0, 3).map((v) => ({
      rank: v.rank,
      venue: v.venue,
      chain: v.chain,
      token: v.token,
      avgPrice: round(v.avgPrice, 2),
      gasUsd: round(v.gasUsd, 4),
      rebalanceCostUsd: round(v.rebalanceCostUsd, 2),
      effectivePrice: round(v.effectivePrice, 2),
      ...(v.premiumBps !== undefined ? { premiumBps: round(v.premiumBps, 1) } : {}),
    })),
    decision: r.decision,
    reasons: r.reasons,
  };
}

/** Deterministic text: the pipeline's own reasoning lines. */
export const deterministicExplanation = (r: PipelineResponse) => r.reasons.join('; ');

/** Every number in a value: numeric leaves and numbers inside strings. */
function numbersIn(x: unknown, out: number[] = []): number[] {
  if (typeof x === 'number' && Number.isFinite(x)) out.push(x);
  else if (typeof x === 'string') out.push(...extractNumbers(x));
  else if (Array.isArray(x)) x.forEach((v) => numbersIn(v, out));
  else if (x && typeof x === 'object') Object.values(x).forEach((v) => numbersIn(v, out));
  return out;
}

const NUM = /\d[\d,]*(?:\.\d+)?/g;
const extractNumbers = (s: string) =>
  (s.match(NUM) ?? []).map((n) => Number(n.replace(/,/g, ''))).filter(Number.isFinite);

/** Numbers in `text` that don't match a fact (exactly, or as that fact rounded). Small counts pass. */
export function ungroundedNumbers(text: string, facts: unknown): number[] {
  const known = numbersIn(facts);
  return (text.match(NUM) ?? [])
    .filter((raw) => {
      const n = Number(raw.replace(/,/g, ''));
      if (Number.isInteger(n) && n <= 10) return false; // "3 venues", "rank 1"
      const decimals = raw.split('.')[1]?.length ?? 0;
      const tol = 0.5 * 10 ** -decimals + 1e-9;
      return !known.some((k) => Math.abs(k - n) <= tol || Math.abs(Math.abs(k) - n) <= tol);
    })
    .map((raw) => Number(raw.replace(/,/g, '')));
}

/** Keep the LLM text only if it is non-empty, short and fully grounded. */
export function acceptExplanation(text: string, r: PipelineResponse): boolean {
  if (!text || text.length > 600) return false;
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean).length;
  return sentences <= 3 && ungroundedNumbers(text, factsFor(r)).length === 0;
}
