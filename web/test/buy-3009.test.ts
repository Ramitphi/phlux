import { describe, expect, it } from 'vitest';
import { getAddress, recoverTypedDataAddress, type Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { getChain } from '@phlux/config';
import {
  authNonce,
  authorizationPayload,
  buyErrorMessage,
  fundingValue,
  shortAddr,
  supports3009,
  walletShortMessage,
  transferAuthTypedData,
} from '@/lib/buy';

const acct = privateKeyToAccount(`0x${'11'.repeat(32)}`);
const VAULT = '0x2382000000000000000000000000000000007f77' as Address;
const NOW = 1_700_000_000_000;

describe('fundingValue', () => {
  it('is notional minus the vault balance, floored at 0', () => {
    expect(fundingValue(50_000_000n, 0n)).toBe(50_000_000n);
    expect(fundingValue(50_000_000n, 20_000_000n)).toBe(30_000_000n);
    expect(fundingValue(50_000_000n, 50_000_000n)).toBe(0n);
    expect(fundingValue(50_000_000n, 90_000_000n)).toBe(0n);
    expect(fundingValue(50_000_000n, null)).toBe(50_000_000n);
  });
});

describe('authNonce', () => {
  it('is 0x + 32 bytes of hex', () => {
    expect(authNonce()).toMatch(/^0x[0-9a-f]{64}$/);
    expect(authNonce(new Uint8Array(32).fill(0xab))).toBe(`0x${'ab'.repeat(32)}`);
    expect(authNonce()).not.toBe(authNonce());
    expect(() => authNonce(new Uint8Array(16))).toThrow();
  });
});

describe('EIP-3009 transferWithAuthorization', () => {
  const nonce = authNonce(new Uint8Array(32).fill(7));
  const td = transferAuthTypedData({
    from: acct.address,
    to: VAULT,
    value: 30_000_000n,
    nowMs: NOW,
    nonce,
  });

  it('uses the Base USDC domain and the exact type', () => {
    expect(td.domain).toEqual({
      name: 'USD Coin',
      version: '2',
      chainId: 8453,
      verifyingContract: getChain('base').cash!.address,
    });
    expect(td.primaryType).toBe('TransferWithAuthorization');
    expect(td.types.TransferWithAuthorization).toEqual([
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' },
      { name: 'validBefore', type: 'uint256' },
      { name: 'nonce', type: 'bytes32' },
    ]);
    expect(td.message.validAfter).toBe(0n);
    expect(td.message.validBefore).toBe(BigInt(NOW / 1000 + 30 * 60));
  });

  it('sends the transfer TO the vault with no spender, as decimal strings', async () => {
    const sig = await acct.signTypedData(td);
    expect(await recoverTypedDataAddress({ ...td, signature: sig })).toBe(acct.address);
    const p = authorizationPayload(td, sig);
    expect(p).toEqual({
      chainId: 8453,
      token: getChain('base').cash!.address,
      from: acct.address,
      to: getAddress(VAULT),
      value: '30000000',
      validAfter: '0',
      validBefore: String(NOW / 1000 + 1800),
      nonce,
      signature: sig,
    });
    expect(p.signature).toMatch(/^0x[0-9a-f]{130}$/);
    expect(p).not.toHaveProperty('spender');
  });
});

describe('old agent errors', () => {
  it('explains an agent that does not know `authorization`', () => {
    const old = /does not accept signed USDC transfers/;
    expect(
      buyErrorMessage(401, {
        error: 'unauthorized',
        message: 'send a USDC permit (or auth when the vault holds the cash)',
      }),
    ).toMatch(old);
    expect(
      buyErrorMessage(400, { error: 'invalid_body', issues: [{ path: ['authorization'] }] }),
    ).toMatch(old);
    expect(buyErrorMessage(400, { error: 'invalid_body', issues: [] })).toBe(
      'The request was rejected as invalid.',
    );
  });
});

it('shortAddr', () => {
  expect(shortAddr('0x2382000000000000000000000000000000007F77')).toBe('0x2382…7F77');
});

describe('per-chain cash domains', () => {
  it('signs USDG on Robinhood Chain with the Global Dollar domain', async () => {
    const td = transferAuthTypedData({
      chain: 'robinhood',
      from: acct.address,
      to: VAULT,
      value: 5_000_000n,
      nowMs: NOW,
      nonce: authNonce(new Uint8Array(32).fill(1)),
    });
    expect(td.domain).toEqual({
      name: 'Global Dollar',
      version: '1',
      chainId: 4663,
      verifyingContract: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
    });
    const p = authorizationPayload(td, await acct.signTypedData(td));
    expect(p).toMatchObject({
      chainId: 4663,
      token: td.domain.verifyingContract,
      to: getAddress(VAULT),
    });
  });

  it('uses USD Coin v2 on Arbitrum and refuses chains without a domain', () => {
    const td = transferAuthTypedData({
      chain: 'arbitrum',
      from: acct.address,
      to: VAULT,
      value: 1n,
      nowMs: NOW,
      nonce: authNonce(),
    });
    expect(td.domain).toMatchObject({ name: 'USD Coin', version: '2', chainId: 42161 });
    expect(supports3009('base') && supports3009('robinhood')).toBe(true);
    expect(supports3009('ethereum')).toBe(false);
    expect(() =>
      transferAuthTypedData({
        chain: 'ethereum',
        from: acct.address,
        to: VAULT,
        value: 1n,
        nowMs: NOW,
        nonce: authNonce(),
      }),
    ).toThrow();
  });
});

describe('walletShortMessage', () => {
  const base = { chain: 'robinhood' as const, have: 0n, need: 50_000_000n };
  it('names the chain, its cash symbol and the balance', () => {
    expect(walletShortMessage({ ...base, walletBalances: {}, candidates: ['base'] })).toBe(
      'Best price is on Robinhood Chain, which uses USDG. You have $0 USDG there and need $50.',
    );
  });
  it('suggests the first candidate where the wallet holds enough', () => {
    const m = walletShortMessage({
      ...base,
      walletBalances: { arbitrum: 10n, base: 80_000_000n },
      candidates: ['arbitrum', 'base'],
    });
    expect(m).toMatch(/You do have USDC on Base/);
  });
});
