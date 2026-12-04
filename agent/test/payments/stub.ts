// Offline facilitator stub: /supported comes from the real Blocky402 responses recorded by WP-26.
import { readFileSync } from 'node:fs';
import type { FacilitatorClient } from '@x402/core/server';
import type { PaymentPayload, PaymentRequirements, SupportedResponse } from '@x402/core/types';

const recorded = JSON.parse(
  readFileSync(new URL('./fixtures/blocky402-supported.json', import.meta.url), 'utf8'),
) as { supported: Record<string, SupportedResponse> };

export const TESTNET = 'https://api.testnet.blocky402.com';

export function stubFacilitator(payer: string, url = TESTNET) {
  const calls = { verify: 0, settle: 0 };
  const client: FacilitatorClient = {
    getSupported: async () => recorded.supported[url]!,
    verify: async () => {
      calls.verify++;
      return { isValid: true, payer };
    },
    settle: async (_p: PaymentPayload, req: PaymentRequirements) => {
      calls.settle++;
      return { success: true, payer, transaction: '0.0.1@1.1', network: req.network };
    },
  };
  return { client, calls };
}

export const decode402 = (res: Response) =>
  JSON.parse(Buffer.from(res.headers.get('payment-required')!, 'base64').toString()) as {
    x402Version: number;
    resource: unknown;
    accepts: PaymentRequirements[];
  };

/** A payment header for the first accept (stub facilitator accepts any payload). */
export function paymentHeader(pr: ReturnType<typeof decode402>, asset?: string) {
  const accepted = pr.accepts.find((a) => !asset || a.asset === asset) ?? pr.accepts[0];
  const payload = {
    x402Version: 2,
    accepted,
    resource: pr.resource,
    payload: { transaction: 'stub' },
  };
  return Buffer.from(JSON.stringify(payload)).toString('base64');
}
