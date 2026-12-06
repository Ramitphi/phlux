// POST /v1/agent/buy: the one-click buy for AI agents, behind an x402 paywall.
// Same body and flow as POST /v1/buy (vault → ENS → EIP-3009 transfer into the vault → trade).
// The x402 payment is the service fee (X402_BUY_PRICE_USD, default $0.05). The order itself is funded
// by the agent's own signed transfer into its vault. A failed buy (non-2xx) is never settled or charged.
import type { ApiRoute } from '../../types.local';
import { createBuyApp } from '../buy';

export const createAgentBuyApp = (opts: Parameters<typeof createBuyApp>[0] = {}) =>
  createBuyApp({ ...opts, payment: opts.payment ?? {} });

export const route: ApiRoute = { basePath: '/v1/agent/buy', app: createAgentBuyApp() };
