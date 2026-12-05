import { describe, expect, it } from 'vitest';
import { CHAINS, VAULT_CHAINS, isVaultChain } from '../src';

describe('VAULT_CHAINS', () => {
  it('is Base, Robinhood Chain and Arbitrum; Ethereum is quote-only', () => {
    expect([...VAULT_CHAINS]).toEqual(['base', 'robinhood', 'arbitrum']);
    expect(isVaultChain('ethereum')).toBe(false);
    expect(isVaultChain('arbitrum')).toBe(true);
  });

  it('only lists EVM chains with an on-chain cash token', () => {
    for (const k of VAULT_CHAINS) {
      expect(CHAINS[k].kind).toBe('evm');
      expect(CHAINS[k].cash?.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    }
  });
});
