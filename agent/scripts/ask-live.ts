// Dev-only live check: calls ask() directly (no x402 payment), real OpenAI via the proxy.
// Usage: OPENAI_API_KEY=proxy-injected pnpm --filter @phlux/agent exec tsx scripts/ask-live.ts "buy $50 of google"
import { ask } from '../src/planner';
import { defaultDeps } from '../src/pipeline/defaults';

const text = process.argv[2] ?? 'buy $50 of google';
const t0 = Date.now();
const out = await ask(text, { pipeline: () => defaultDeps() });
console.log(JSON.stringify({ ...out, ms: Date.now() - t0 }, null, 2));
setTimeout(() => process.exit(0), 1_500);
