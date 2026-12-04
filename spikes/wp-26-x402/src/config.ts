// x402 facilitator + network config for the WP-26 spike.
// Facilitator URLs: https://blocky402.com · https://x402.org/facilitator · https://docs.cdp.coinbase.com/x402
// USDC ids come from the libraries' default-asset tables (@x402/hedera, @x402/evm), not hard-coded here.
import type { Network } from "@x402/core/types";

export type Mode = "testnet" | "mainnet";

export interface PayRail {
  label: string;
  network: Network;
  facilitatorUrl: string;
  payTo: string;
  needsApiKey: boolean;
}

// Placeholders: no real accounts are committed. Set them via env before a live run.
const HEDERA_PAYTO = process.env.PHLUX_HEDERA_PAYTO ?? "0.0.1001";
const EVM_PAYTO = process.env.PHLUX_EVM_PAYTO ?? "0x000000000000000000000000000000000000dEaD";

export const RAILS: Record<Mode, PayRail[]> = {
  testnet: [
    { label: "Hedera testnet via Blocky402", network: "hedera:testnet", facilitatorUrl: "https://api.testnet.blocky402.com", payTo: HEDERA_PAYTO, needsApiKey: false },
    { label: "Base Sepolia via x402.org", network: "eip155:84532", facilitatorUrl: "https://x402.org/facilitator", payTo: EVM_PAYTO, needsApiKey: false },
  ],
  mainnet: [
    { label: "Hedera mainnet via Blocky402", network: "hedera:mainnet", facilitatorUrl: "https://api.blocky402.com", payTo: HEDERA_PAYTO, needsApiKey: false },
    // CDP needs CDP_API_KEY_ID / CDP_API_KEY_SECRET (JWT auth headers, e.g. via @coinbase/x402).
    { label: "Base mainnet via Coinbase CDP", network: "eip155:8453", facilitatorUrl: "https://api.cdp.coinbase.com/platform/v2/x402", payTo: EVM_PAYTO, needsApiKey: true },
  ],
};

export const PRICES = {
  quote: "$0.005",
  intentFee: "$0.05",
} as const;

export const mode = (): Mode => (process.env.PHLUX_X402_MODE === "mainnet" ? "mainnet" : "testnet");
