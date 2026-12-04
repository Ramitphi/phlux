// Planner (WP-16): ask = parseIntent -> quotePipeline -> explain. OpenAI when available; every
// LLM step has a deterministic fallback so the demo never breaks. See README.md.
import { quotePipeline, type PipelineDeps, type PipelineResponse } from '../pipeline';
import { logger } from '../logger';
import { fallbackParse, toIntent, UnknownAssetError, type Intent } from './intent';
import { acceptExplanation, deterministicExplanation, factsFor } from './explain';
import { llmExplain, llmFromEnv, llmParseIntent, type Llm } from './llm';

export * from './intent';
export { factsFor, deterministicExplanation, ungroundedNumbers } from './explain';
export { llmFromEnv, type Llm, type OpenAILike } from './llm';

export interface PlannerDeps {
  /** null = no LLM (deterministic only). Omit to build from env. */
  llm?: Llm | null;
  /** Pipeline deps, or a factory (built lazily so parse errors never touch venues). */
  pipeline: PipelineDeps | (() => PipelineDeps);
  vault?: `0x${string}`;
}

export interface AskResult {
  intent: Intent;
  /** null for `status` (not wired to a vault reader yet). */
  result: PipelineResponse | null;
  explanation: string;
  llm: { model: string | null; used: boolean; intent: boolean; explain: boolean };
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const resolveLlm = (d: { llm?: Llm | null }) => (d.llm === undefined ? llmFromEnv() : d.llm);

/** NL -> Intent. Unknown assets throw UnknownAssetError (never retried on the regex path). */
export async function parseIntent(
  text: string,
  deps: { llm?: Llm | null } = {},
): Promise<{ intent: Intent; llmUsed: boolean }> {
  const llm = resolveLlm(deps);
  if (llm) {
    try {
      return { intent: toIntent(await llmParseIntent(llm, text), text), llmUsed: true };
    } catch (err) {
      if (err instanceof UnknownAssetError) throw err;
      logger.warn({ err: errMsg(err) }, 'planner: LLM intent failed; using regex parser');
    }
  }
  return { intent: fallbackParse(text), llmUsed: false };
}

/** ≤3 grounded sentences; falls back to the pipeline's reasoning text. */
export async function explain(
  result: PipelineResponse,
  deps: { llm?: Llm | null } = {},
): Promise<{ text: string; llmUsed: boolean }> {
  const llm = resolveLlm(deps);
  if (llm) {
    try {
      const text = await llmExplain(llm, factsFor(result));
      if (acceptExplanation(text, result)) return { text, llmUsed: true };
      logger.warn({ text }, 'planner: LLM explanation rejected (ungrounded or too long)');
    } catch (err) {
      logger.warn({ err: errMsg(err) }, 'planner: LLM explain failed; using pipeline reasoning');
    }
  }
  return { text: deterministicExplanation(result), llmUsed: false };
}

export async function ask(text: string, deps: PlannerDeps): Promise<AskResult> {
  const llm = resolveLlm(deps);
  const { intent, llmUsed: intentLlm } = await parseIntent(text, { llm });
  if (intent.action === 'status' || !intent.asset) {
    return {
      intent,
      result: null,
      explanation: 'Vault status is not available from the planner yet; ask for a quote instead.',
      llm: { model: llm?.model ?? null, used: intentLlm, intent: intentLlm, explain: false },
    };
  }
  const pipeline = typeof deps.pipeline === 'function' ? deps.pipeline() : deps.pipeline;
  const result = await quotePipeline(
    { asset: intent.asset, side: intent.side, notionalUsd: intent.notionalUsd, vault: deps.vault },
    pipeline,
  );
  const ex = await explain(result, { llm });
  return {
    intent,
    result,
    explanation: ex.text,
    llm: {
      model: llm?.model ?? null,
      used: intentLlm || ex.llmUsed,
      intent: intentLlm,
      explain: ex.llmUsed,
    },
  };
}
