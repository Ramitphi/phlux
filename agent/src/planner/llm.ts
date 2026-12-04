// OpenAI adapter. The rest of the planner sees only this narrow interface, so tests mock it.
import OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import { ASSETS } from '@phlux/config';
import { loadEnv } from '../env';
import { withTimeout } from '../pipeline';
import { llmIntentSchema, type LlmIntent } from './intent';

/** The slice of the OpenAI client the planner uses (Responses API). */
export interface OpenAILike {
  responses: {
    parse(body: unknown, opts?: unknown): Promise<{ output_parsed: unknown }>;
    create(body: unknown, opts?: unknown): Promise<{ output_text: string }>;
  };
}

export interface Llm {
  client: OpenAILike;
  model: string;
  timeoutMs: number;
}

export const LLM_TIMEOUT_MS = 10_000;

/**
 * Real client from env, or null (planner runs fully deterministic). With no key set, the default
 * placeholder is only useful behind the injecting proxy, so null unless HTTPS_PROXY is set.
 */
export function llmFromEnv(env: Record<string, string | undefined> = process.env): Llm | null {
  const e = loadEnv(env);
  if (!env.OPENAI_API_KEY?.trim() && !(env.HTTPS_PROXY ?? env.https_proxy)) return null;
  const client = new OpenAI({ apiKey: e.OPENAI_API_KEY, timeout: LLM_TIMEOUT_MS, maxRetries: 0 });
  return {
    client: client as unknown as OpenAILike,
    model: e.OPENAI_MODEL,
    timeoutMs: LLM_TIMEOUT_MS,
  };
}

const INTENT_PROMPT = `You turn a trading request for tokenized US stocks into fields.
Supported assets (ticker: name): ${ASSETS.map((a) => `${a.symbol}: ${a.name}`).join('; ')}.
Return the ticker when the user means one of these (company names, brands and tickers count);
otherwise return the asset exactly as written. action: buy, sell, quote (price check, "how much"),
status (vault/portfolio status). notionalUsd: the dollar amount, null if none. Never guess numbers.`;

export async function llmParseIntent(llm: Llm, text: string): Promise<LlmIntent> {
  const res = await withTimeout(
    llm.client.responses.parse(
      {
        model: llm.model,
        input: [
          { role: 'system', content: INTENT_PROMPT },
          { role: 'user', content: text },
        ],
        text: { format: zodTextFormat(llmIntentSchema, 'intent') },
      },
      { timeout: llm.timeoutMs },
    ),
    llm.timeoutMs,
    'openai intent',
  );
  return llmIntentSchema.parse(res.output_parsed);
}

const EXPLAIN_PROMPT = `Explain a venue-routing decision for a tokenized-stock order in at most 3 short
plain-English sentences: why the winning venue won (all-in effective price after gas and rebalance
costs) and what the policy decided and why. Use ONLY numbers that appear in FACTS, written as they
appear there (prices as $284.01). No field names. Never invent prices, fees or venues. If source is "mock", say quotes are illustrative.`;

export async function llmExplain(llm: Llm, facts: unknown): Promise<string> {
  const res = await withTimeout(
    llm.client.responses.create(
      {
        model: llm.model,
        input: [
          { role: 'system', content: EXPLAIN_PROMPT },
          { role: 'user', content: `FACTS:\n${JSON.stringify(facts)}` },
        ],
      },
      { timeout: llm.timeoutMs },
    ),
    llm.timeoutMs,
    'openai explain',
  );
  return res.output_text.trim();
}
