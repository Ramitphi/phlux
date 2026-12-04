// x402 payment options for the WP-26 spike. The 402 `accepts` list is built from PAYMENT_OPTIONS,
// so adding a rail (e.g. Base USDC) is config-only: add/enable an entry, register its scheme.
// Facilitators: https://blocky402.com/docs/networks/ · https://x402.org/facilitator · https://docs.cdp.coinbase.com/x402
// USDC token ids come from the libraries' default-asset tables (@x402/hedera, @x402/evm).
import type { Network, Price } from "@x402/core/types";

export type Mode = "testnet" | "mainnet";

export interface PaymentOption {
  id: string;
  mode: Mode;
  network: Network;
  token: "USDC" | "HBAR";
  facilitatorUrl: string;
  payTo: string;
  needsApiKey: boolean;
  enabled: boolean; // v1 = Hedera only (orchestrator decision 2026-12-04)
}

// Placeholders: no real accounts are committed. Set them via env before a live run.
const HEDERA_PAYTO = process.env.PHLUX_HEDERA_PAYTO ?? "0.0.1001";
const EVM_PAYTO = process.env.PHLUX_EVM_PAYTO ?? "0x000000000000000000000000000000000000dEaD";
const BLOCKY_TEST = "https://api.testnet.blocky402.com";
const BLOCKY_MAIN = "https://api.blocky402.com";

export const PAYMENT_OPTIONS: PaymentOption[] = [
  { id: "hedera-testnet-usdc", mode: "testnet", network: "hedera:testnet", token: "USDC", facilitatorUrl: BLOCKY_TEST, payTo: HEDERA_PAYTO, needsApiKey: false, enabled: true },
  { id: "hedera-testnet-hbar", mode: "testnet", network: "hedera:testnet", token: "HBAR", facilitatorUrl: BLOCKY_TEST, payTo: HEDERA_PAYTO, needsApiKey: false, enabled: true },
  { id: "hedera-mainnet-usdc", mode: "mainnet", network: "hedera:mainnet", token: "USDC", facilitatorUrl: BLOCKY_MAIN, payTo: HEDERA_PAYTO, needsApiKey: false, enabled: true },
  { id: "hedera-mainnet-hbar", mode: "mainnet", network: "hedera:mainnet", token: "HBAR", facilitatorUrl: BLOCKY_MAIN, payTo: HEDERA_PAYTO, needsApiKey: false, enabled: true },
  // Roadmap (disabled in v1). Enabling one only needs `enabled: true` here; server.ts already registers EVM schemes.
  { id: "base-sepolia-usdc", mode: "testnet", network: "eip155:84532", token: "USDC", facilitatorUrl: "https://x402.org/facilitator", payTo: EVM_PAYTO, needsApiKey: false, enabled: false },
  // CDP needs CDP_API_KEY_ID / CDP_API_KEY_SECRET (JWT auth headers).
  { id: "base-mainnet-usdc", mode: "mainnet", network: "eip155:8453", token: "USDC", facilitatorUrl: "https://api.cdp.coinbase.com/platform/v2/x402", payTo: EVM_PAYTO, needsApiKey: true, enabled: false },
];

export const PRICES_USD = { quote: 0.005, intentFee: 0.05 } as const;

// HBAR/USD for pricing HBAR options. Stub via env; production should read a live feed
// (e.g. SaucerSwap pool or Chainlink HBAR/USD) and add a small buffer for drift.
const hbarUsd = () => Number(process.env.PHLUX_HBAR_USD ?? "0.25");

/** USD amount -> x402 Price for an option. USDC uses the scheme's "$" money parser; HBAR is tinybars on asset 0.0.0. */
export function priceFor(opt: PaymentOption, usd: number): Price {
  if (opt.token === "USDC") return `$${usd}`;
  return { asset: "0.0.0", amount: String(Math.ceil((usd / hbarUsd()) * 1e8)) };
}

export const mode = (): Mode => (process.env.PHLUX_X402_MODE === "mainnet" ? "mainnet" : "testnet");
export const activeOptions = (m: Mode = mode()) => PAYMENT_OPTIONS.filter(o => o.enabled && o.mode === m);
