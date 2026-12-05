import { describe, expect, it } from 'vitest';
import type { ChainKey } from '@phlux/config';
import { CCTP_FIXED_USD, defaultRebalanceCost, railFor } from '../../src/ranking/rebalance';

describe('railFor', () => {
  const cctp: ChainKey[] = ['ethereum', 'base', 'arbitrum'];

  it('uses CCTP between every pair of Ethereum, Base and Arbitrum, both directions', () => {
    for (const a of cctp)
      for (const b of cctp) if (a !== b) expect(railFor(a, b), `${a}->${b}`).toBe('cctp');
  });

  it('uses LI.FI to and from Robinhood Chain (USDG, no Circle USDC)', () => {
    for (const c of cctp) {
      expect(railFor(c, 'robinhood')).toBe('lifi');
      expect(railFor('robinhood', c)).toBe('lifi');
    }
  });

  it('has no rail to Hedera or within one chain', () => {
    expect(railFor('arbitrum', 'hedera')).toBe('none');
    expect(railFor('hedera', 'arbitrum')).toBe('none');
    expect(railFor('arbitrum', 'arbitrum')).toBe('none');
  });
});

describe('defaultRebalanceCost with Arbitrum', () => {
  it('charges the CCTP fixed fee plus ~$0.01 L2 source gas from Arbitrum', () => {
    expect(defaultRebalanceCost('arbitrum', 'base', 1000)).toBeCloseTo(CCTP_FIXED_USD + 0.01, 6);
    expect(defaultRebalanceCost('arbitrum', 'ethereum', 1000)).toBeCloseTo(
      CCTP_FIXED_USD + 0.01,
      6,
    );
  });

  it('charges Ethereum gas when Ethereum is the source', () => {
    expect(defaultRebalanceCost('ethereum', 'arbitrum', 1000)).toBeCloseTo(
      CCTP_FIXED_USD + 0.19,
      6,
    );
  });

  it('charges the LI.FI 0.25% fee to Robinhood Chain', () => {
    expect(defaultRebalanceCost('arbitrum', 'robinhood', 1000)).toBeCloseTo(2.51, 6);
  });
});
