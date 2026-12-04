// GET /.well-known/agent.json (free): A2A agent card so any AI agent can discover Phlux,
// its skills, prices and accepted x402 payment networks (from PAYMENT_OPTIONS).
// A2A spec: https://a2a-protocol.org/latest/specification/ · x402 extension:
// https://github.com/google-agentic-commerce/a2a-x402
import { Hono } from 'hono';
import type { ApiRoute } from '../../types.local';
import {
  enabledOptions,
  PAYMENT_OPTIONS,
  payToHedera,
  quotePriceUsd,
  type PaymentOption,
} from '../../payments';

/** Parent ENS name; vault subnames live under it. */
export const ENS_NAME = 'phluxtrade.eth';

export interface AgentCardOptions {
  baseUrl: string;
  options?: readonly PaymentOption[];
  payTo?: string;
}

export function agentCard({ baseUrl, options = PAYMENT_OPTIONS, payTo }: AgentCardOptions) {
  const quotePrice = quotePriceUsd();
  return {
    protocolVersion: '0.3.0',
    name: 'Phlux',
    description:
      'Best-execution agent for tokenized stocks across Ethereum, Base, Robinhood Chain and Hedera. Pay per call with x402.',
    url: `${baseUrl}/v1`,
    version: '0.1.0',
    provider: { organization: 'Phlux', url: baseUrl },
    capabilities: {
      streaming: false,
      extensions: [
        {
          uri: 'https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.1',
          required: true,
        },
      ],
    },
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    skills: [
      {
        id: 'quote',
        name: 'Quote',
        description:
          'GET /v1/quote?asset=GOOGL&side=buy&notionalUsd=100 → ranked venues with reasoning',
        tags: ['x402', 'paid'],
        examples: ['/v1/quote?asset=GOOGL&side=buy&notionalUsd=100'],
      },
      {
        id: 'quote-preview',
        name: 'Quote preview',
        description:
          'GET /v1/preview/quote?asset=GOOGL&side=buy&notionalUsd=50 → same ranking, free, notional ≤ $100, rate-limited, not logged',
        tags: ['free', 'preview'],
        examples: ['/v1/preview/quote?asset=GOOGL&side=buy&notionalUsd=50'],
      },
    ],
    'x-ens': ENS_NAME,
    'x-x402': {
      configured: Boolean(payTo),
      pricingUsd: { 'GET /v1/quote': quotePrice, 'GET /v1/preview/quote': 0 },
      accepts: enabledOptions(options).map((o) => ({
        id: o.id,
        network: o.network,
        asset: o.asset,
        facilitator: o.facilitatorUrl,
        payTo: payTo ?? null,
      })),
    },
  };
}

export const app = new Hono();
app.get('/agent.json', (c) => {
  const baseUrl = process.env.PUBLIC_BASE_URL ?? new URL(c.req.url).origin;
  return c.json(agentCard({ baseUrl, payTo: payToHedera() }));
});

export const route: ApiRoute = { basePath: '/.well-known', app };
