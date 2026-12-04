// Task 3: how the Phlux agent would buy a stock on Hedera through SODAX. NOT EXECUTED in this spike.
// Type-checked against @sodax/sdk + @sodax/wallet-sdk-core 2.4.0 (`pnpm typecheck`).
// Sources: https://docs.sodax.com/hedera/quickstart · https://docs.sodax.com/hedera/swaps
//          https://docs.sodax.com/developers/how-to/robinhood-stocks
import { ChainKeys, Sodax, SolverIntentStatusCode, type XToken } from '@sodax/sdk';
import { EvmWalletProvider } from '@sodax/wallet-sdk-core';

export async function buyStockOnHedera(opts: { privateKey: `0x${string}`; symbol: string; usdc: number; slippageBps: bigint }) {
  // 1. Signer: an ECDSA (secp256k1) Hedera account. ED25519 accounts cannot sign the EVM intent tx.
  const walletProvider = new EvmWalletProvider({
    privateKey: opts.privateKey,
    chainId: ChainKeys.HEDERA_MAINNET,
    rpcUrl: 'https://mainnet.hashio.io/api', // any Hedera JSON-RPC relay
  });
  const me = await walletProvider.getWalletAddress();
  const sodax = new Sodax();

  // 2. Tokens from the SDK config (never hard-coded). Stocks newer than the SDK release need sodax.api.swaps instead.
  const tokens = sodax.swaps.getSupportedSwapTokensByChainId(ChainKeys.HEDERA_MAINNET);
  const pick = (s: string): XToken => tokens.find((t) => t.symbol === s) ?? (() => { throw new Error(`${s} unsupported`); })();
  const usdc = pick('USDC');
  const stock = pick(opts.symbol);

  // 3. Association: the recipient must ALREADY be associated with the stock token. An auto-association slot
  //    is not enough (delivery gas is too low). One-off tx per token, paid in HBAR.
  const ready = await sodax.spoke.hedera.checkDestination({ address: me, token: stock.address });
  if (!ready.ready) {
    if (ready.reason !== 'not_associated') throw new Error(`cannot receive ${opts.symbol}: ${ready.reason}`);
    const assoc = await sodax.spoke.hedera.requestAssociation({ srcAddress: me, token: stock.address, walletProvider });
    if (!assoc.ok) throw assoc.error;
  }

  // 4. Quote (exact_input is the only type). Minimum input is ~$2; below that: "Input amount too low" (-23).
  const inputAmount = BigInt(Math.round(opts.usdc * 10 ** usdc.decimals));
  const quote = await sodax.swaps.getQuote({
    token_src: usdc.address, token_src_blockchain_id: ChainKeys.HEDERA_MAINNET,
    token_dst: stock.address, token_dst_blockchain_id: ChainKeys.HEDERA_MAINNET,
    amount: inputAmount, quote_type: 'exact_input',
  });
  if (!quote.ok) throw new Error(`quote failed: ${JSON.stringify(quote.error)}`);
  const deadline = await sodax.swaps.getSwapDeadline(300n);
  if (!deadline.ok) throw deadline.error;

  const params = {
    inputToken: usdc.address, outputToken: stock.address, inputAmount,
    minOutputAmount: (quote.value.quoted_amount * (10_000n - opts.slippageBps)) / 10_000n,
    deadline: deadline.value, allowPartialFill: false,
    srcChainKey: ChainKeys.HEDERA_MAINNET, dstChainKey: ChainKeys.HEDERA_MAINNET,
    srcAddress: me, dstAddress: me,
    solver: '0x0000000000000000000000000000000000000000', data: '0x',
  } as const;

  // 5. Approval: USDC is an HTS token pulled through its ERC-20 facade, so it needs an allowance (HBAR would not).
  const allowance = await sodax.swaps.isAllowanceValid({ params, walletProvider });
  if (!allowance.ok) throw allowance.error;
  if (!allowance.value) {
    const approval = await sodax.swaps.approve({ params, walletProvider });
    if (!approval.ok) throw approval.error; // SDK waits for the receipt
  }

  // 6. Create intent on Hedera -> relay to the Sonic hub -> solver notified. `ok` != filled.
  const swap = await sodax.swaps.swap({ params, walletProvider, timeout: 120_000 });
  if (!swap.ok) throw new Error(`swap failed: ${JSON.stringify(swap.error)}`); // e.g. RELAY_TIMEOUT, EXECUTION_FAILED
  const hubTx = swap.value.intentDeliveryInfo.dstTxHash as `0x${string}`;

  // 7. Poll until SOLVED (3) or FAILED (4). NOT_FOUND (-1) is not terminal right after submission.
  for (let i = 0; i < 60; i++) {
    const st = await sodax.swaps.getStatus({ intent_tx_hash: hubTx });
    if (st.ok && st.value.status === SolverIntentStatusCode.SOLVED) return { hubTx, fillTx: st.value.fill_tx_hash };
    if (st.ok && st.value.status === SolverIntentStatusCode.FAILED) break;
    await new Promise((r) => setTimeout(r, 3_000));
  }
  // 8. Not filled: cancel to recover the locked USDC (sodax.swaps.cancelIntent with the Intent from getIntent()).
  throw new Error(`intent ${hubTx} not solved; cancel and refund`);
}
