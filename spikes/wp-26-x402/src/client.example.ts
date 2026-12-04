// WP-26 step 4: how another AI agent would use Phlux. Type-checked only; never run against mainnet.
//   1. discover: ENS text record on phluxtrade.eth -> API base URL (+ A2A agent card)
//   2. call a paid route -> HTTP 402 + PAYMENT-REQUIRED header
//   3. @x402/fetch picks a payment option it can pay (Hedera or Base), signs, retries
//   4. read the PAYMENT-RESPONSE header (settlement tx + payer)
import { createPublicClient, http } from "viem";
import { mainnet, baseSepolia } from "viem/chains";
import { normalize } from "viem/ens";
import { privateKeyToAccount } from "viem/accounts";
import { PrivateKey } from "@hiero-ledger/sdk";
import { x402Client, wrapFetchWithPayment, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { toClientEvmSigner } from "@x402/evm";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { createClientHederaSigner } from "@x402/hedera";

// Proposed ENS text record keys (WP-20 would set them): "url" (site) and "x402.api" (API base).
const PHLUX_ENS = "phluxtrade.eth";
const API_TEXT_KEY = "x402.api";

export async function discoverPhlux(): Promise<{ api: string; card: unknown }> {
  const ens = createPublicClient({ chain: mainnet, transport: http() });
  const api = await ens.getEnsText({ name: normalize(PHLUX_ENS), key: API_TEXT_KEY });
  if (!api) throw new Error(`${PHLUX_ENS} has no ${API_TEXT_KEY} text record`);
  const card = await (await fetch(new URL("/.well-known/agent.json", api))).json();
  return { api, card };
}

/** Build a paying fetch that can settle on Hedera (HTS USDC via Blocky402) and/or Base (USDC, EIP-3009). */
export function payingFetch(env: { HEDERA_ACCOUNT_ID?: string; HEDERA_PRIVATE_KEY?: string; EVM_PRIVATE_KEY?: `0x${string}` }) {
  const client = new x402Client();
  if (env.HEDERA_ACCOUNT_ID && env.HEDERA_PRIVATE_KEY) {
    // Payer signs a TransferTransaction (payer -> payTo); the facilitator adds the fee-payer signature and submits.
    const signer = createClientHederaSigner(env.HEDERA_ACCOUNT_ID, PrivateKey.fromStringECDSA(env.HEDERA_PRIVATE_KEY), { network: "hedera:testnet" });
    client.register("hedera:testnet", new ExactHederaScheme(signer));
  }
  if (env.EVM_PRIVATE_KEY) {
    // Roadmap (v1 is Hedera-only): payer signs an EIP-3009 transferWithAuthorization; the facilitator submits it and pays gas.
    const account = privateKeyToAccount(env.EVM_PRIVATE_KEY);
    const publicClient = createPublicClient({ chain: baseSepolia, transport: http() });
    client.register("eip155:84532", new ExactEvmScheme(toClientEvmSigner(account, publicClient)));
  }
  return wrapFetchWithPayment(fetch, client);
}

export async function buyViaPhlux() {
  const { api } = await discoverPhlux();
  const pay = payingFetch({
    HEDERA_ACCOUNT_ID: process.env.HEDERA_ACCOUNT_ID,
    HEDERA_PRIVATE_KEY: process.env.HEDERA_PRIVATE_KEY,
  });

  const quoteRes = await pay(new URL("/v1/quote?asset=GOOGL&side=buy&notionalUsd=100", api));
  const quote = await quoteRes.json();

  // The intent must be paid from the account that owns the vault behind `ens`.
  const intentRes = await pay(new URL("/v1/intents", api), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ens: "myagent.phluxtrade.eth", text: "buy $50 of GOOGL at best all-in price" }),
  });
  const receipt = intentRes.headers.get("payment-response");
  const settlement = receipt ? decodePaymentResponseHeader(receipt) : undefined;
  return { quote, intent: await intentRes.json(), settlement }; // settlement.payer, settlement.transaction
}
