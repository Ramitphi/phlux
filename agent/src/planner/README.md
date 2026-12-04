# planner

OpenAI planner (`openai` SDK, Responses API): `ask(text)` = `parseIntent` → `quotePipeline` → `explain` (WP-16).

- `intent.ts`: structured intent `{ action, asset, side, notionalUsd, urgency? }`. Assets resolve
  only against `@phlux/config` (`UnknownAssetError` otherwise). `fallbackParse` is a regex parser
  used when there is no LLM or the call fails.
- `llm.ts`: OpenAI adapter (`OPENAI_API_KEY`, `OPENAI_MODEL` default `gpt-5.5`), structured output
  via zod, 10 s timeout, no retries.
- `explain.ts`: the LLM sees only rounded FACTS from the pipeline result; any number in its text
  that is not in FACTS (or > 3 sentences) discards it for the pipeline's deterministic reasoning.

Served by `POST /v1/ask` (`src/api/ask`). Live check: `scripts/ask-live.ts` (in the sandbox run it
with `NODE_USE_ENV_PROXY=1` so Node's fetch uses the injecting proxy).
