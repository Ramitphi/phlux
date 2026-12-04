// SODAX is intent-based (no calldata swap), so execution lives outside the `Venue` interface.
// Flow verified (type-level) in spikes/wp-05-hedera/src/intent-flow.example.ts. NEVER broadcasts unless dryRun=false.
import { ChainKeys, Sodax, type IEvmWalletProvider } from '@sodax/sdk';
import type { Quote } from '@phlux/config';
import { checkAssociation, evmAddressOf } from './association';
import type { SodaxQuoteRaw } from './quote';

export interface ExecuteIntentArgs {
  quote: Quote;
  /** Must wrap an ECDSA (secp256k1) Hedera key; ED25519 accounts cannot create intents. */
  hederaSigner: IEvmWalletProvider;
  /** Hedera account (0.0.x) that receives the output token; must be explicitly associated. */
  recipientAccountId: string;
  slippageBps?: number;
  /** Default true: build and validate the intent, submit nothing. */
  dryRun?: boolean;
  /** Injected for tests. */
  sodax?: Pick<Sodax, 'swaps'>;
}

export async function executeIntent(args: ExecuteIntentArgs) {
  const { quote, hederaSigner, recipientAccountId, slippageBps = 50, dryRun = true } = args;
  if (quote.venue !== 'sodax') throw new Error(`not a SODAX quote: ${quote.venue}`);
  const raw = quote.raw as SodaxQuoteRaw;

  const assoc = await checkAssociation(recipientAccountId, raw.outputTokenId);
  if (!assoc.ready) {
    throw new Error(
      `${recipientAccountId} cannot receive ${raw.outputTokenId}: ${assoc.reason} (associate explicitly first)`,
    );
  }
  const [srcAddress, dstAddress] = await Promise.all([
    hederaSigner.getWalletAddress(),
    evmAddressOf(recipientAccountId),
  ]);
  const quoted = BigInt(raw.quotedAmount);
  const params = {
    inputToken: raw.inputToken,
    outputToken: raw.outputToken,
    inputAmount: BigInt(raw.inputAmount),
    minOutputAmount: (quoted * BigInt(10_000 - slippageBps)) / 10_000n,
    allowPartialFill: false,
    srcChainKey: ChainKeys.HEDERA_MAINNET,
    dstChainKey: ChainKeys.HEDERA_MAINNET,
    srcAddress,
    dstAddress,
    solver: '0x0000000000000000000000000000000000000000',
    data: '0x',
  } as const;
  if (dryRun) return { dryRun: true as const, params };

  const sodax = args.sodax ?? new Sodax();
  const deadline = await sodax.swaps.getSwapDeadline(300n);
  if (!deadline.ok) throw deadline.error;
  const full = { ...params, deadline: deadline.value };
  // HTS tokens (USDC, stock on sell) are pulled via their ERC-20 facade and need an allowance; native HBAR does not.
  if (raw.inputSymbol !== 'HBAR') {
    const ok = await sodax.swaps.isAllowanceValid({ params: full, walletProvider: hederaSigner });
    if (!ok.ok) throw ok.error;
    if (!ok.value) {
      const approval = await sodax.swaps.approve({ params: full, walletProvider: hederaSigner });
      if (!approval.ok) throw approval.error;
    }
  }
  // `ok` means the intent was created and relayed, not filled: poll sodax.swaps.getStatus with the hub tx hash.
  const swap = await sodax.swaps.swap({
    params: full,
    walletProvider: hederaSigner,
    timeout: 120_000,
  });
  if (!swap.ok) throw swap.error;
  return { dryRun: false as const, params: full, swap: swap.value };
}
