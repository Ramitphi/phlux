// x402 payment options as config. The 402 `accepts` list is built from this array, so adding
// a rail (e.g. Base USDC via CDP) is a config change: flip `enabled` and register its scheme.
// v1 accepts Hedera only (USDC + HBAR) via the Blocky402 facilitator (no API key).
// Facilitators: https://blocky402.com/docs/networks/ · https://docs.cdp.coinbase.com/x402
// USDC token ids are not listed here: the scheme's "$" money parser resolves them from the
// @x402/hedera / @x402/evm default-asset tables (spike: spikes/wp-26-x402, branch claude/wp-26-x402).
import type { Network, Price } from '@x402/core/types';
import { loadEnv } from '../env';

export type HederaNetwork = 'testnet' | 'mainnet';

export interface PaymentOption {
  id: string;
  network: Network;
  asset: 'USDC' | 'HBAR';
  facilitatorUrl: string;
  enabled: boolean;
}

const BLOCKY402: Record<HederaNetwork, string> = {
  testnet: 'https://api.testnet.blocky402.com',
  mainnet: 'https://api.blocky402.com',
};

/** All options for a Hedera network. Disabled entries are roadmap and never offered. */
export function paymentOptions(hedera: HederaNetwork): PaymentOption[] {
  const network = `hedera:${hedera}` as Network;
  const facilitatorUrl = BLOCKY402[hedera];
  return [
    { id: `hedera-${hedera}-usdc`, network, asset: 'USDC', facilitatorUrl, enabled: true },
    { id: `hedera-${hedera}-hbar`, network, asset: 'HBAR', facilitatorUrl, enabled: true },
    // Roadmap: Base USDC via Coinbase CDP (needs CDP_API_KEY_ID / CDP_API_KEY_SECRET).
    {
      id: hedera === 'mainnet' ? 'base-mainnet-usdc' : 'base-sepolia-usdc',
      network: hedera === 'mainnet' ? 'eip155:8453' : 'eip155:84532',
      asset: 'USDC',
      facilitatorUrl:
        hedera === 'mainnet'
          ? 'https://api.cdp.coinbase.com/platform/v2/x402'
          : 'https://x402.org/facilitator',
      enabled: false,
    },
  ];
}

const env = () => loadEnv();

/** Options for the configured `HEDERA_NETWORK` (default mainnet). */
export const PAYMENT_OPTIONS: readonly PaymentOption[] = paymentOptions(env().HEDERA_NETWORK);

export const enabledOptions = (opts: readonly PaymentOption[] = PAYMENT_OPTIONS) =>
  opts.filter((o) => o.enabled);

/** Hedera account that receives payments; undefined = payments not configured. */
export const payToHedera = (): string | undefined => env().X402_PAYTO_HEDERA_ACCOUNT;

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v && Number.isFinite(n) && n > 0 ? n : fallback;
};

// TODO(follow-up): move these two into env.ts / .env.example (out of this WP's scope).
/** Price of `GET /v1/quote` in USD. */
export const quotePriceUsd = () => num(process.env.X402_QUOTE_PRICE_USD, 0.01);
/** HBAR/USD used to price HBAR options. Stub; a live feed (SaucerSwap / Chainlink) replaces it. */
export const hbarUsd = () => num(process.env.X402_HBAR_USD, 0.048);

/** USD amount -> x402 Price. USDC uses the scheme's "$" parser; HBAR is tinybars on asset 0.0.0. */
export function priceFor(opt: PaymentOption, usd: number): Price {
  if (opt.asset === 'USDC') return `$${usd}`;
  return { asset: '0.0.0', amount: String(Math.ceil((usd / hbarUsd()) * 1e8)) };
}

export interface AcceptEntry {
  scheme: 'exact';
  network: Network;
  payTo: string;
  price: Price;
}

/** The 402 `accepts` list: one `exact` entry per enabled option. */
export function buildAccepts(
  priceUsd: number,
  payTo: string,
  opts: readonly PaymentOption[] = PAYMENT_OPTIONS,
): AcceptEntry[] {
  return enabledOptions(opts).map((o) => ({
    scheme: 'exact',
    network: o.network,
    payTo,
    price: priceFor(o, priceUsd),
  }));
}
