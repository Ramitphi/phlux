// Dev-only live check: calls quotePipeline directly, so no x402 payment is involved.
// Usage: pnpm --filter @phlux/agent exec tsx scripts/live-quote.ts GOOGL buy 50 [0xVault]
import { quotePipeline } from '../src/pipeline';
import { defaultDeps } from '../src/pipeline/defaults';

const [asset = 'GOOGL', side = 'buy', notional = '50', vault] = process.argv.slice(2);
const res = await quotePipeline(
  {
    asset,
    side: side as 'buy' | 'sell',
    notionalUsd: Number(notional),
    vault: vault as `0x${string}` | undefined,
  },
  defaultDeps(),
);
console.log(JSON.stringify(res, null, 2));
// Give the fire-and-forget HCS log a moment, then exit (SDK clients keep the loop alive).
setTimeout(() => process.exit(0), 1_500);
