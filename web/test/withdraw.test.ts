import { describe, expect, it } from 'vitest';
import type { Account } from '@/lib/buy';
import type { UiHolding } from '@/lib/portfolio';
import {
  deployedVault,
  isVaultOwner,
  txUrl,
  withdrawError,
  withdrawableHoldings,
} from '@/lib/withdraw';

const VAULT = '0x1111111111111111111111111111111111111111';
const OWNER = '0xAbCdEf0000000000000000000000000000000001';
const acct = (over: Partial<Account> = {}): Account => ({
  owner: OWNER as Account['owner'],
  vault: VAULT,
  deployed: { base: true },
  ...over,
});
const h = (over: Partial<UiHolding>): UiHolding => ({
  chain: 'base',
  symbol: 'USDC',
  kind: 'cash',
  amount: '1.5',
  valueUsd: 1.5,
  token: '0x2222222222222222222222222222222222222222',
  explorerUrl: '',
  ...over,
});

describe('deployedVault', () => {
  it('returns the vault when deployed on the chain', () => {
    expect(deployedVault(acct(), 'base')).toBe(VAULT);
  });
  it('is null when not deployed there, missing, or malformed', () => {
    expect(deployedVault(acct({ deployed: { base: false } }), 'base')).toBeNull();
    expect(deployedVault(acct(), 'robinhood')).toBeNull();
    expect(deployedVault(acct({ vault: null }), 'base')).toBeNull();
    expect(deployedVault(acct({ vault: '0x12' as Account['vault'] }), 'base')).toBeNull();
    expect(deployedVault(null, 'base')).toBeNull();
  });
});

describe('withdrawableHoldings', () => {
  it('keeps non-zero ERC-20s on the chain, cash first', () => {
    const out = withdrawableHoldings(
      [
        h({ symbol: 'TSLA', kind: 'stock', token: '0x3333333333333333333333333333333333333333' }),
        h({ symbol: 'ETH', kind: 'native', token: 'native' }),
        h({ symbol: 'USDC' }),
        h({ symbol: 'NVDA', kind: 'stock', amount: '0', token: '0x4444444444444444444444444444444444444444' }),
        h({ symbol: 'USDC', chain: 'robinhood' }),
      ],
      'base',
    );
    expect(out.map((x) => x.symbol)).toEqual(['USDC', 'TSLA']);
  });
});

describe('isVaultOwner', () => {
  it('compares case-insensitively', () => {
    expect(isVaultOwner(OWNER.toLowerCase(), OWNER)).toBe(true);
    expect(isVaultOwner(VAULT, OWNER)).toBe(false);
    expect(isVaultOwner(undefined, OWNER)).toBe(false);
    expect(isVaultOwner(OWNER, undefined)).toBe(false);
  });
});

describe('txUrl / withdrawError', () => {
  it('builds explorer tx links', () => {
    expect(txUrl('https://basescan.org/', '0xab')).toBe('https://basescan.org/tx/0xab');
  });
  it('makes wallet errors readable', () => {
    expect(withdrawError(new Error('User rejected the request.\nDetails…'))).toBe(
      'You cancelled the withdrawal.',
    );
    expect(withdrawError(new Error('reverted: NotOwner()'))).toBe('Only the vault owner can withdraw.');
    expect(withdrawError('boom\nmore')).toBe('boom');
  });
});
