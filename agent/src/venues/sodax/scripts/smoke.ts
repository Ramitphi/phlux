// Live, read-only GOOGL quote via SODAX (no keys, no signing):
//   cd agent && npx tsx src/venues/sodax/scripts/smoke.ts [usd=10]
import { GOOGL_HEDERA } from '../data';
import { quoteSodax } from '../quote';

const usd = Number(process.argv[2] ?? 10);
for (const input of ['HBAR', 'USDC'] as const) {
  const q = await quoteSodax(
    {
      asset: 'GOOGL',
      token: GOOGL_HEDERA,
      side: 'buy',
      notionalUsd: usd,
      amountIn: '0',
      slippageBps: 50,
    },
    { input },
  );
  const eff = q.avgPrice * (1 + q.gasUsd / usd);
  console.log(
    `$${usd} ${input}->GOOGL avgPrice=${q.avgPrice.toFixed(2)} gasUsd=${q.gasUsd} effective=${eff.toFixed(2)} out=${q.amountOut}`,
  );
}
