// WP-26 step 3: minimal x402-paid Phlux API (Express + @x402/express v2).
// Paid: GET /v1/quote, POST /v1/intents (payer must equal the vault owner).
// Free: GET /.well-known/agent.json (A2A agent card).
import express, { type Request } from "express";
import { paymentMiddleware, x402ResourceServer, type ExpressAdapter } from "@x402/express";
import { HTTPFacilitatorClient, type FacilitatorClient, type HTTPTransportContext, type RoutesConfig } from "@x402/core/server";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { PRICES_USD, activeOptions, mode, priceFor, type PaymentOption } from "./config.js";

// Stand-in for the vault registry (WP-20 ENS + factory). ens -> owner address per rail family.
export type Owners = Map<string, { hedera?: string; evm?: string }>;

export interface AppOptions {
  options?: PaymentOption[];
  facilitators?: FacilitatorClient[];
  owners?: Owners;
  baseUrl?: string;
}

// The 402 `accepts` list is derived from the payment-option config: one entry per enabled option.
export const accepts = (options: PaymentOption[], usd: number) =>
  options.map(o => ({ scheme: "exact", network: o.network, payTo: o.payTo, price: priceFor(o, usd) }));

/** Same owner check for both rails: Hedera ids compare exactly, EVM addresses case-insensitively. */
export function payerIsOwner(payer: string | undefined, owner: { hedera?: string; evm?: string } | undefined): boolean {
  if (!payer || !owner) return false;
  if (payer.startsWith("0x")) return owner.evm?.toLowerCase() === payer.toLowerCase();
  return owner.hedera === payer;
}

export function agentCard(baseUrl: string, options: PaymentOption[]) {
  return {
    protocolVersion: "0.3.0",
    name: "Phlux",
    description: "Best-execution agent for tokenized stocks across Ethereum, Base, Robinhood Chain and Hedera.",
    url: `${baseUrl}/v1`,
    version: "0.0.1-spike",
    capabilities: {
      extensions: [{ uri: "https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.1", required: true }],
    },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: [
      { id: "quote", name: "Quote", description: "GET /v1/quote?asset=GOOGL&side=buy&notionalUsd=100 → ranked venues with reasoning", tags: ["x402", "paid"] },
      { id: "onboard", name: "Onboard", description: "POST /v1/agents → vault + ENS subname under phluxtrade.eth for the caller wallet", tags: ["x402"] },
      { id: "intent", name: "Intent", description: "POST /v1/intents → decide and execute from the caller's own vault; x402 payer must be the vault owner", tags: ["x402", "paid"] },
    ],
    "x-x402": {
      pricingUsd: { "GET /v1/quote": PRICES_USD.quote, "POST /v1/intents": PRICES_USD.intentFee },
      accepts: options.map(o => ({ network: o.network, token: o.token, facilitator: o.facilitatorUrl, payTo: o.payTo })),
    },
  };
}

export function createApp(opts: AppOptions = {}) {
  const options = opts.options ?? activeOptions();
  const owners: Owners = opts.owners ?? new Map();
  const baseUrl = opts.baseUrl ?? "http://localhost:4021";
  const urls = [...new Set(options.map(o => o.facilitatorUrl))];
  const facilitators = opts.facilitators ?? urls.map(url => new HTTPFacilitatorClient({ url }));

  const server = new x402ResourceServer(facilitators);
  for (const network of new Set(options.map(o => o.network))) {
    server.register(network, network.startsWith("hedera:") ? new ExactHederaScheme() : new ExactEvmScheme());
  }

  // Payer = owner auth. The facilitator's /verify returns `payer` (Hedera: the debited 0.0.x
  // account in the signed TransferTransaction; EVM: EIP-3009 authorization.from). We gate
  // /v1/intents here, BEFORE the handler runs and before anything is settled.
  server.onAfterVerify(async ctx => {
    const http = (ctx.transportContext as HTTPTransportContext | undefined)?.request;
    if (!http) return;
    // ExpressAdapter keeps the Express request in a TS-private field; we use it to hand the payer to the handler.
    const req = (http.adapter as unknown as { req: Request }).req;
    req.res!.locals.x402Payer = ctx.result.payer;
    if (http.path !== "/v1/intents") return;
    const ens = (http.adapter as ExpressAdapter).getBody() as { ens?: string } | undefined;
    if (!payerIsOwner(ctx.result.payer, owners.get(ens?.ens ?? ""))) {
      return { abort: true, reason: "payer_not_vault_owner", message: `payer ${ctx.result.payer} does not own ${ens?.ens}` };
    }
  });

  const routes: RoutesConfig = {
    "GET /v1/quote": { accepts: accepts(options, PRICES_USD.quote), description: "Ranked venues for a tokenized-stock order", mimeType: "application/json" },
    "POST /v1/intents": { accepts: accepts(options, PRICES_USD.intentFee), description: "Execute a trade from the payer's own vault", mimeType: "application/json" },
  };

  const app = express();
  app.use(express.json());
  app.get("/.well-known/agent.json", (_req, res) => { res.json(agentCard(baseUrl, options)); });
  app.use(paymentMiddleware(routes, server));

  app.get("/v1/quote", (req, res) => {
    res.json({
      stub: true,
      asset: req.query.asset, side: req.query.side, notionalUsd: Number(req.query.notionalUsd),
      paidBy: res.locals.x402Payer,
      venues: [{ venue: "uniswap", chain: "base", allInPriceUsd: 0, reasoning: "stub" }],
    });
  });
  app.post("/v1/intents", (req, res) => {
    res.json({ stub: true, ens: req.body?.ens, executedFor: res.locals.x402Payer, decisionId: "stub" });
  });
  return app;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 4021);
  createApp().listen(port, () => console.log(`Phlux x402 spike (${mode()}) on http://localhost:${port}`));
}
