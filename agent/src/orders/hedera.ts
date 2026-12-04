// Live Hedera wiring for orders: ECDSA signer for SODAX, refund transfer, x402 payment decoding.
// Never used by tests; nothing here runs unless ORDERS_LIVE=true and the agent key is set.
import {
  AccountId,
  Client,
  Hbar,
  PrivateKey,
  TokenId,
  Transaction,
  TransferTransaction,
} from '@hashgraph/sdk';
import { createHash } from 'node:crypto';
import { createWalletClient, createPublicClient, http, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { IEvmWalletProvider } from '@sodax/sdk';
import { getChain } from '@phlux/config';
import type { PaymentInfo } from './index';

/** `IEvmWalletProvider` over viem for the agent's ECDSA Hedera key (Hashio JSON-RPC relay). */
export function hederaEvmSigner(privateKeyHex: string, rpcUrl?: string): IEvmWalletProvider {
  const pk = (privateKeyHex.startsWith('0x') ? privateKeyHex : `0x${privateKeyHex}`) as Hex;
  const account = privateKeyToAccount(pk);
  const transport = http(rpcUrl ?? getChain('hedera').rpcUrls[0]);
  const chain = {
    id: 295,
    name: 'Hedera',
    nativeCurrency: { name: 'HBAR', symbol: 'HBAR', decimals: 18 },
    rpcUrls: { default: { http: [] as string[] } },
  };
  const wallet = createWalletClient({ account, chain, transport });
  const pub = createPublicClient({ chain, transport });
  return {
    chainType: 'EVM',
    getWalletAddress: async () => account.address,
    sendTransaction: (tx) => wallet.sendTransaction({ to: tx.to, value: tx.value, data: tx.data }),
    waitForTransactionReceipt: async (hash) =>
      (await pub.waitForTransactionReceipt({ hash })) as never,
  } as IEvmWalletProvider;
}

/** All 32-byte hex hashes in a SODAX result (src tx, hub tx, …). */
export function collectTxHashes(v: unknown): string[] {
  const out = new Set<string>();
  const walk = (x: unknown) => {
    if (typeof x === 'string' && /^0x[0-9a-fA-F]{64}$/.test(x)) out.add(x);
    else if (x && typeof x === 'object') Object.values(x).forEach(walk);
  };
  walk(v);
  return [...out];
}

/** Refund: TransferTransaction of the same asset/amount from the agent back to the payer. */
export function hederaRefunder(network: 'mainnet' | 'testnet', accountId: string, keyHex: string) {
  const key = PrivateKey.fromStringECDSA(keyHex);
  const client = (network === 'mainnet' ? Client.forMainnet() : Client.forTestnet()).setOperator(
    AccountId.fromString(accountId),
    key,
  );
  return async (p: PaymentInfo): Promise<string> => {
    const amount = BigInt(p.amount);
    const tx = new TransferTransaction().setTransactionMemo(`phlux refund ${p.txId}`);
    if (p.asset === '0.0.0') {
      const hbar = Hbar.fromTinybars(amount.toString());
      tx.addHbarTransfer(accountId, hbar.negated()).addHbarTransfer(p.payer, hbar);
    } else {
      const token = TokenId.fromString(p.asset);
      tx.addTokenTransfer(token, accountId, -Number(amount));
      tx.addTokenTransfer(token, p.payer, Number(amount));
    }
    const resp = await tx.execute(client);
    await resp.getReceipt(client);
    return resp.transactionId.toString();
  };
}

/** Decode the x402 PAYMENT-SIGNATURE header into what refunds and idempotency need. */
export function decodePayment(header: string, payer: string, settled = false): PaymentInfo {
  const p = JSON.parse(Buffer.from(header, 'base64').toString()) as {
    accepted?: { asset?: string; amount?: string };
    payload?: { transaction?: string };
  };
  const raw = p.payload?.transaction ?? header;
  let txId: string | undefined;
  try {
    txId = Transaction.fromBytes(Buffer.from(raw, 'base64')).transactionId?.toString();
  } catch {
    /* not a Hedera tx (tests, other rails) */
  }
  return {
    payer,
    txId: txId ?? `sha256:${createHash('sha256').update(raw).digest('hex')}`,
    asset: p.accepted?.asset ?? 'unknown',
    amount: p.accepted?.amount ?? '0',
    settled,
  };
}
