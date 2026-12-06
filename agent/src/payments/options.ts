// x402 payment options as config. The 402 `accepts` list is built from this array.
// Hedera USDC + HBAR via Blocky402 (no API key) plus EVM USDC rails (Base via Coinbase CDP),
// which turn on from env (see README). Payers pick any offered rail.
// Facilitators: https://blocky402.com/docs/networks/ · https://docs.cdp.coinbase.com/x402
// USDC token ids are not listed here: the scheme's "$" money parser resolves them from the
// @x402/hedera / @x402/evm default-asset tables (spike: spikes/wp-26-x402, branch claude/wp-26-x402).
import type { Network, Price } from '@x402/core/types';
import { loadEnv } from '../env';

export type HederaNetwork = 'testnet' | 'mainnet';
type Env = Record<string, string | undefined>;

export interface PaymentOption {
  id: string;
  network: Network;
  asset: 'USDC' | 'HBAR';
  facilitatorUrl: string;
  enabled: boolean;
  /** Which receive address this rail pays: `X402_PAYTO_HEDERA_ACCOUNT` or `X402_PAYTO_EVM_ADDRESS`. */
  payTo: 'hedera' | 'evm';
  /** Facilitator auth. 'cdp' = Coinbase CDP API-key JWT (CDP_API_KEY_ID / CDP_API_KEY_SECRET). */
  auth?: 'cdp';
}

const BLOCKY402: Record<HederaNetwork, string> = {
  testnet: 'https://api.testnet.blocky402.com',
  mainnet: 'https://api.blocky402.com',
};

export const CDP_FACILITATOR = 'https://api.cdp.coinbase.com/platform/v2/x402';

/**
 * EVM networks we know a facilitator for (USDC via the `exact` scheme; the USDC address and
 * EIP-712 domain come from @x402/evm's default-asset table). To add a chain: add a row here
 * (only if its facilitator advertises the network in GET /supported), then list it in
 * `X402_EVM_NETWORKS`. Blocky402's hosted mainnet only serves hedera:mainnet, so Base uses CDP.
 */
export const EVM_FACILITATORS: Record<string, { name: string; url: string; auth?: 'cdp' }> = {
  'eip155:8453': { name: 'base-mainnet', url: CDP_FACILITATOR, auth: 'cdp' },
  'eip155:84532': { name: 'base-sepolia', url: 'https://x402.org/facilitator' },
};

/** CAIP-2 EVM networks to offer: `X402_EVM_NETWORKS` (comma list) or Base for the Hedera env. */
export function evmNetworks(hedera: HederaNetwork, e: Env = process.env): string[] {
  const list = e.X402_EVM_NETWORKS?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list ?? [hedera === 'mainnet' ? 'eip155:8453' : 'eip155:84532'];
}

export const cdpKey = (e: Env = process.env) =>
  e.CDP_API_KEY_ID && e.CDP_API_KEY_SECRET
    ? { id: e.CDP_API_KEY_ID, secret: e.CDP_API_KEY_SECRET }
    : undefined;

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** EVM address that receives payments; undefined (or malformed) = EVM rails off. */
export const payToEvm = (e: Env = process.env): string | undefined => {
  const a = e.X402_PAYTO_EVM_ADDRESS?.trim();
  return a && EVM_ADDRESS.test(a) ? a : undefined;
};

/**
 * All options: Hedera USDC + HBAR (Blocky402, always on) and one USDC rail per EVM network,
 * enabled only when `X402_PAYTO_EVM_ADDRESS` is set and the facilitator's auth is configured.
 * Unknown networks in `X402_EVM_NETWORKS` are listed disabled (no facilitator).
 */
export function paymentOptions(hedera: HederaNetwork, e: Env = process.env): PaymentOption[] {
  const network = `hedera:${hedera}` as Network;
  const facilitatorUrl = BLOCKY402[hedera];
  const hederaRail = { network, facilitatorUrl, enabled: true, payTo: 'hedera' } as const;
  const evm = evmNetworks(hedera, e).map((n): PaymentOption => {
    const f = EVM_FACILITATORS[n];
    const authOk = !f?.auth || (f.auth === 'cdp' && !!cdpKey(e));
    return {
      id: `${f?.name ?? n}-usdc`,
      network: n as Network,
      asset: 'USDC',
      facilitatorUrl: f?.url ?? '',
      enabled: !!f && authOk && !!payToEvm(e),
      payTo: 'evm',
      auth: f?.auth,
    };
  });
  return [
    { id: `hedera-${hedera}-usdc`, asset: 'USDC', ...hederaRail },
    { id: `hedera-${hedera}-hbar`, asset: 'HBAR', ...hederaRail },
    ...evm,
  ];
}

const env = () => loadEnv();

/** Options for the configured `HEDERA_NETWORK` (default mainnet). */
export const PAYMENT_OPTIONS: readonly PaymentOption[] = paymentOptions(env().HEDERA_NETWORK);

export const enabledOptions = (opts: readonly PaymentOption[] = PAYMENT_OPTIONS) =>
  opts.filter((o) => o.enabled);

/**
 * Hedera account that receives payments: `X402_PAYTO_HEDERA_ACCOUNT`, else the agent's own
 * `HEDERA_ACCOUNT_ID` (x402 is live with no extra setting). Undefined = Hedera rails not configured.
 */
export const payToHedera = (): string | undefined =>
  env().X402_PAYTO_HEDERA_ACCOUNT ?? env().HEDERA_ACCOUNT_ID;

/** Receive address for a rail. */
export const payToFor = (opt: PaymentOption): string | undefined =>
  opt.payTo === 'evm' ? payToEvm() : payToHedera();

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v && Number.isFinite(n) && n > 0 ? n : fallback;
};

// TODO(follow-up): move these (and the EVM/CDP vars above) into env.ts / .env.example (out of this WP's scope).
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

/** The 402 `accepts` list: one `exact` entry per enabled option that has a payTo address. */
export function buildAccepts(
  priceUsd: number,
  payTo: string | ((o: PaymentOption) => string | undefined) = payToFor,
  opts: readonly PaymentOption[] = PAYMENT_OPTIONS,
): AcceptEntry[] {
  return enabledOptions(opts).flatMap((o) => {
    const to = typeof payTo === 'string' ? payTo : payTo(o);
    return to
      ? [{ scheme: 'exact' as const, network: o.network, payTo: to, price: priceFor(o, priceUsd) }]
      : [];
  });
}
