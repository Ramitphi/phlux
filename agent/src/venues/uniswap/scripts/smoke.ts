// Live, read-only smoke test: a $100 GOOGL buy quote on each chain. Not run in CI.
//   cd agent && NODE_USE_ENV_PROXY=1 pnpm tsx src/venues/uniswap/scripts/smoke.ts
// Token addresses are the WP-03 verified set (spikes/wp-03-quotes/out/tokens.json); smoke-only.
import type { IssuerToken } from '@phlux/config';
import { CASH } from '../data';
import { venue } from '../index';

const GOOGL: IssuerToken[] = [
  {
    chain: 'ethereum',
    address: '0xbA47214eDd2bb43099611b208f75E4b42FDcfEDc',
    decimals: 18,
    symbol: 'GOOGLon',
    asset: 'GOOGL',
    issuer: 'ondo',
    source: 'spike WP-03',
  },
  {
    chain: 'base',
    address: '0xb2000000000000000000002D0BA3164cc74f58B7',
    decimals: 8,
    symbol: 'GOOGLc',
    asset: 'GOOGL',
    issuer: 'coinbase',
    source: 'https://docs.base.org/specifications/b20/tokenized-stocks-on-base',
  },
  {
    chain: 'robinhood',
    address: '0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3',
    decimals: 18,
    symbol: 'GOOGL',
    asset: 'GOOGL',
    issuer: 'robinhood',
    source: 'spike WP-03',
  },
];
const USD = 100;

for (const token of GOOGL) {
  const cash = CASH[token.chain]!;
  const amountIn = (BigInt(USD) * 10n ** BigInt(cash.decimals)).toString();
  const label = `${token.chain.padEnd(9)} ${token.symbol.padEnd(8)}`;
  try {
    const q = await venue.quote({
      asset: 'GOOGL',
      token,
      side: 'buy',
      notionalUsd: USD,
      amountIn,
      slippageBps: 50,
    });
    const impact = q.priceImpactBps ?? 'n/a';
    console.log(
      `${label} $${USD} ${cash.symbol} -> $${q.avgPrice.toFixed(2)}/share, gas $${q.gasUsd.toFixed(4)}, impact ${impact} bps`,
    );
  } catch (err) {
    console.log(`${label} ERROR ${(err as Error).message}`);
  }
}
