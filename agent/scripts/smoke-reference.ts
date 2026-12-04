// Live smoke: GOOGL from Chainlink on Base (24/7 feed preferred). Read-only; no keys needed.
// Run: pnpm --filter @phlux/agent exec tsx scripts/smoke-reference.ts [TICKER]
import { reference } from '../src/reference/chainlink';

const asset = process.argv[2] ?? 'GOOGL';
const p = await reference.price(asset);
console.log(JSON.stringify(p, null, 2));
if (!p) process.exit(1);
