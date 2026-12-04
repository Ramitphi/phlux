// Zod-validated environment. Every key is optional so the agent boots with nothing set;
// modules check for what they need and report themselves unavailable otherwise.
import { z } from 'zod';

/** Uniswap and Gemini keys are injected by the network proxy; any placeholder works in dev. */
export const PROXY_PLACEHOLDER = 'proxy-injected';

const hex32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'expected 0x-prefixed 32-byte hex');
const hederaId = z.string().regex(/^\d+\.\d+\.\d+$/, 'expected Hedera account id like 0.0.1234');
const url = z.url();

export const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(8787),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
  GEMINI_API_KEY: z.string().min(1).default(PROXY_PLACEHOLDER),
  UNISWAP_API_KEY: z.string().min(1).default(PROXY_PLACEHOLDER),
  /** Pyth Hermes key: not issued yet. Absent => Pyth reference source is unavailable. */
  PYTH_API_KEY: z.string().min(1).optional(),
  /** EVM agent signer (vault `agent` role). */
  AGENT_PRIVATE_KEY: hex32.optional(),
  HEDERA_NETWORK: z.enum(['mainnet', 'testnet']).default('testnet'),
  HEDERA_ACCOUNT_ID: hederaId.optional(),
  /** ECDSA (secp256k1) key, hex. */
  HEDERA_PRIVATE_KEY: z.string().min(1).optional(),
  /** Hedera account that receives x402 API payments. */
  X402_PAYTO_HEDERA_ACCOUNT: hederaId.optional(),
  RPC_URL_ETHEREUM: url.optional(),
  RPC_URL_BASE: url.optional(),
  RPC_URL_ROBINHOOD: url.optional(),
  RPC_URL_HEDERA: url.optional(),
  RPC_URL_SOLANA: url.optional(),
});

export type Env = z.infer<typeof envSchema>;

/** Parse env; blank strings count as unset. Throws with a readable message on invalid values. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ''),
  );
  const result = envSchema.safeParse(cleaned);
  if (!result.success) throw new Error(`Invalid agent env:\n${z.prettifyError(result.error)}`);
  return result.data;
}
