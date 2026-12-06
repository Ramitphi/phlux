// Portfolio "Withdraw to my wallet" (WP-50, audit S4): ABI fragments + pure helpers (unit-tested).
// The vault's onlyOwner withdraw is contracts/src/PhluxVault.sol `withdraw(address token, uint256 amount)`.
import type { Account } from './buy';
import type { UiHolding } from './portfolio';

export const VAULT_WITHDRAW_ABI = [
  {
    type: 'function',
    name: 'withdraw',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'token', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'owner',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'address' }],
  },
] as const;

export const ERC20_BALANCE_ABI = [
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
] as const;

const ADDR = /^0x[0-9a-fA-F]{40}$/;

/** The vault address when the account has one deployed on `chain`, else null. */
export function deployedVault(account: Account | null | undefined, chain: string): string | null {
  if (!account?.vault || !ADDR.test(account.vault)) return null;
  return account.deployed[chain as keyof Account['deployed']] === true ? account.vault : null;
}

/** ERC-20 holdings of the vault on `chain` with a non-zero balance (cash first, then stocks). */
export function withdrawableHoldings(holdings: UiHolding[], chain: string): UiHolding[] {
  return holdings
    .filter((h) => h.chain === chain && h.kind !== 'native' && ADDR.test(h.token))
    .filter((h) => Number(h.amount) > 0)
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'cash' ? -1 : 1));
}

/** Case-insensitive owner check; false when either side is missing. */
export const isVaultOwner = (onchainOwner: string | null | undefined, wallet?: string | null) =>
  !!onchainOwner && !!wallet && onchainOwner.toLowerCase() === wallet.toLowerCase();

/** Explorer link for a tx hash, e.g. https://basescan.org/tx/0x… */
export const txUrl = (explorerUrl: string, hash: string) =>
  `${explorerUrl.replace(/\/+$/, '')}/tx/${hash}`;

/** Wallet errors → one short sentence (user rejection is common and not an error). */
export function withdrawError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/user rejected|denied|rejected the request/i.test(msg)) return 'You cancelled the withdrawal.';
  if (/NotOwner/i.test(msg)) return 'Only the vault owner can withdraw.';
  return msg.split('\n')[0]!.slice(0, 200);
}
