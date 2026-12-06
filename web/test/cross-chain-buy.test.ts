// WP-63: pay from another vault chain; the agent bridges to the winning chain and buys there.
import { describe, expect, it } from 'vitest';
import { crossChainNote, pickFundingChain } from '@/lib/buy';
import { buyStepRows, type BuyResponse } from '@/lib/one-click';

const VAULT = '0x23827f11B22D74e849D0835A0cB043ef2fbe7F77' as const;

describe('pickFundingChain', () => {
  it('picks the first other chain where the wallet holds the full notional', () => {
    expect(
      pickFundingChain({
        chain: 'robinhood',
        notionalUsd: 5,
        walletBalances: { base: 10_000_000n, arbitrum: 50_000_000n },
        candidates: ['base', 'arbitrum'],
      }),
    ).toBe('base');
    expect(
      pickFundingChain({
        chain: 'robinhood',
        notionalUsd: 5,
        walletBalances: { base: 1_000_000n, arbitrum: 50_000_000n },
        candidates: ['base', 'arbitrum'],
      }),
    ).toBe('arbitrum');
  });

  it('null when no other chain covers it; never picks the buy chain itself', () => {
    expect(
      pickFundingChain({
        chain: 'base',
        notionalUsd: 5,
        walletBalances: { base: 99_000_000n, robinhood: 1n },
        candidates: ['base', 'robinhood'],
      }),
    ).toBeNull();
  });
});

describe('crossChainNote', () => {
  it('says where the cash comes from, where it is bridged and the cost', () => {
    expect(crossChainNote({ notionalUsd: 5, from: 'base', to: 'robinhood', vault: VAULT })).toBe(
      'Sign to move $5 USDC from Base into your Phlux vault 0x2382…7F77. The agent bridges it to Robinhood Chain (≈$0.02) and buys there. No spending permission is granted.',
    );
  });
});

describe('buyStepRows with cross-chain funding', () => {
  const base = (over: Partial<BuyResponse>): BuyResponse => ({
    owner: VAULT,
    vault: VAULT,
    chain: 'robinhood',
    fundingChain: 'base',
    decision: 'execute',
    steps: {
      vault: { status: 'sent' },
      fund: { status: 'sent', txUrl: 'https://basescan.org/tx/0x1' },
      bridge: { status: 'sent', txUrl: 'https://basescan.org/tx/0x2' },
      trade: { status: 'sent', txHash: '0x3' },
    },
    ...over,
  });

  it('shows the bridge row with its tx between funding and the trade', () => {
    const rows = buyStepRows(base({}), 5);
    expect(rows.map((r) => r.key)).toEqual(['vault', 'fund', 'bridge', 'trade']);
    expect(rows[2]).toMatchObject({
      tone: 'ok',
      title: 'Bridged $5 from Base to Robinhood Chain',
      link: { href: 'https://basescan.org/tx/0x2', label: 'bridge tx' },
    });
  });

  it('bridging: the trade row says the agent buys when the cash lands', () => {
    const rows = buyStepRows(
      base({
        status: 'bridging',
        steps: {
          vault: { status: 'sent' },
          fund: { status: 'sent' },
          bridge: { status: 'sent' },
          trade: {
            status: 'skipped',
            message: '$5 is on its way to your vault on Robinhood Chain',
          },
        },
      }),
      5,
    );
    expect(rows.at(-1)).toMatchObject({
      key: 'trade',
      tone: 'neutral',
      title: 'Buying on Robinhood Chain as soon as your cash lands',
      notes: ['$5 is on its way to your vault on Robinhood Chain'],
    });
  });
});
