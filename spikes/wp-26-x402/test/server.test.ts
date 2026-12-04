// Proves: unpaid -> HTTP 402 with a valid PaymentRequired built from the option config, agent card served,
// and payer == owner gating on /v1/intents. Facilitators are stubbed with the real /supported
// responses recorded in out/facilitators.json, so the test is offline and deterministic.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { FacilitatorClient } from "@x402/core/server";
import type { PaymentPayload, PaymentRequirements, SupportedResponse } from "@x402/core/types";
import { createApp, payerIsOwner, type Owners } from "../src/server.js";
import { PAYMENT_OPTIONS, activeOptions, type PaymentOption } from "../src/config.js";

const recorded = JSON.parse(readFileSync(new URL("../out/facilitators.json", import.meta.url), "utf8"));
const supportedOf = (url: string): SupportedResponse => recorded.results.find((r: { url: string }) => r.url === url).supported;

const stub = (url: string, payer: string): FacilitatorClient => ({
  getSupported: async () => supportedOf(url),
  verify: async () => ({ isValid: true, payer }),
  settle: async (_p: PaymentPayload, req: PaymentRequirements) => ({ success: true, payer, transaction: "0xstub", network: req.network }),
});

const v1 = activeOptions("testnet");
const OWNER = "0.0.4242";
const owners: Owners = new Map([["alice.phluxtrade.eth", { hedera: OWNER }]]);

async function start(payer: string, options: PaymentOption[] = v1) {
  const urls = [...new Set(options.map(o => o.facilitatorUrl))];
  const app = createApp({ options, owners, facilitators: urls.map(u => stub(u, payer)) });
  const srv = app.listen(0);
  await new Promise(r => srv.once("listening", r));
  return { base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => srv.close() };
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");

describe("Phlux x402 spike server", () => {
  const paymentRequired = async (base: string) => {
    const res = await fetch(`${base}/v1/quote?asset=GOOGL&side=buy&notionalUsd=100`);
    expect(res.status).toBe(402);
    const pr = JSON.parse(Buffer.from(res.headers.get("payment-required")!, "base64").toString());
    expect(pr.x402Version).toBe(2);
    return pr.accepts as PaymentRequirements[];
  };

  it("v1: 402 offers only Hedera USDC + HBAR, from the option config", async () => {
    const s = await start(OWNER);
    const accepts = await paymentRequired(s.base);
    s.close();
    expect(accepts.map(a => a.network)).toEqual(["hedera:testnet", "hedera:testnet"]);
    const [usdc, hbar] = accepts;
    expect(usdc).toMatchObject({ scheme: "exact", asset: "0.0.429274", amount: "5000", payTo: v1[0].payTo });
    expect(usdc.extra.feePayer).toMatch(/^0\.0\.\d+$/);
    expect(hbar).toMatchObject({ scheme: "exact", asset: "0.0.0", amount: "2000000" }); // $0.005 / $0.25 = 0.02 HBAR
  });

  it("adding Base USDC is config-only", async () => {
    const withBase = [...v1, { ...PAYMENT_OPTIONS.find(o => o.id === "base-sepolia-usdc")!, enabled: true }];
    const s = await start(OWNER, withBase);
    const accepts = await paymentRequired(s.base);
    s.close();
    expect(accepts.find(a => a.network === "eip155:84532")).toMatchObject({ amount: "5000", asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" });
  });

  it("serves the A2A agent card for free", async () => {
    const s = await start(OWNER);
    const card = await (await fetch(`${s.base}/.well-known/agent.json`)).json();
    expect(card.skills.map((k: { id: string }) => k.id)).toEqual(["quote", "onboard", "intent"]);
    expect(card["x-x402"].pricingUsd["GET /v1/quote"]).toBe(0.005);
    s.close();
  });

  async function payIntent(payer: string) {
    const s = await start(payer);
    const pr = JSON.parse(Buffer.from((await fetch(`${s.base}/v1/intents`, { method: "POST" })).headers.get("payment-required")!, "base64").toString());
    const accepted = pr.accepts.find((a: PaymentRequirements) => a.asset === "0.0.429274");
    const payload = { x402Version: 2, accepted, resource: pr.resource, payload: { transaction: "stub" } };
    const res = await fetch(`${s.base}/v1/intents`, {
      method: "POST",
      headers: { "content-type": "application/json", "payment-signature": b64(payload) },
      body: JSON.stringify({ ens: "alice.phluxtrade.eth", text: "buy $50 GOOGL" }),
    });
    s.close();
    return res;
  }

  it("executes an intent when the verified payer owns the vault", async () => {
    const res = await payIntent(OWNER);
    expect(res.status).toBe(200);
    expect((await res.json()).executedFor).toBe(OWNER);
  });

  it("rejects an intent paid by someone else", async () => {
    const res = await payIntent("0.0.9999");
    expect(res.status).toBe(402);
  });

  it("compares Hedera ids exactly and EVM addresses case-insensitively", () => {
    expect(payerIsOwner("0xAbC", { evm: "0xabc" })).toBe(true);
    expect(payerIsOwner("0.0.1", { hedera: "0.0.2" })).toBe(false);
    expect(payerIsOwner(undefined, { hedera: "0.0.1" })).toBe(false);
  });
});
