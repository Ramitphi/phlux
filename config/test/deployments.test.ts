import { describe, expect, it } from 'vitest';
import { FACTORY_DEPLOYMENTS, VAULT_CHAINS, VAULT_FACTORY_ADDRESS, factoryFor, getChain } from '../src';

describe('factory deployments', () => {
  it('has a factory on every vault chain, at the same address', () => {
    for (const chain of VAULT_CHAINS) {
      expect(factoryFor(chain)).toBe(VAULT_FACTORY_ADDRESS);
      expect(FACTORY_DEPLOYMENTS[chain]?.chainId).toBe(getChain(chain).chainId);
    }
  });

  it('has no factory on quote-only chains', () => {
    expect(factoryFor('ethereum')).toBeNull();
    expect(factoryFor('hedera')).toBeNull();
  });

  it('stores well-formed tx hashes', () => {
    for (const d of Object.values(FACTORY_DEPLOYMENTS)) {
      expect(d!.factoryTx).toMatch(/^0x[0-9a-f]{64}$/);
      expect(d!.configTx).toMatch(/^0x[0-9a-f]{64}$/);
    }
  });
});
