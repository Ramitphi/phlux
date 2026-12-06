import { describe, expect, it, vi } from 'vitest';
import { recoverTypedDataAddress, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { createBuyClient } from '@/lib/buy';
import {
  buildBuyBody,
  buyStepRows,
  isAgentHandle,
  permitDeadline,
  permitPayload,
  permitTypedData,
  shortfall,
  type BuyResponse,
} from '@/lib/one-click';
import { hasVault, vaultRows } from '@/lib/onboard-live';

const KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const signer = privateKeyToAccount(KEY);
const AGENT = '0x2222222222222222222222222222222222222222';
const VAULT = '0x3333333333333333333333333333333333333333';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

describe('shortfall', () => {
  it('is what the vault is missing', () => {
    expect(shortfall(10n, 50n)).toBe(40n);
    expect(shortfall(50n, 50n)).toBe(0n);
    expect(shortfall(80n, 50n)).toBe(0n);
    expect(shortfall(undefined, 50n)).toBe(50n);
  });
});

describe('USDC permit', () => {
  const td = permitTypedData({
    owner: signer.address,
    spender: AGENT,
    value: 40_000_000n,
    nonce: 3n,
    deadline: permitDeadline(1_700_000_000_000),
    name: 'USD Coin',
    version: '2',
  });
  it('targets Base USDC with the EIP-2612 Permit type', () => {
    expect(td.domain).toEqual({
      name: 'USD Coin',
      version: '2',
      chainId: 8453,
      verifyingContract: USDC,
    });
    expect(td.message.deadline).toBe(1_700_000_000n + 1800n);
    expect(td.types.Permit.map((f) => f.name)).toEqual([
      'owner',
      'spender',
      'value',
      'nonce',
      'deadline',
    ]);
  });
  it('signs and recovers to the owner; payload stringifies bigints', async () => {
    const sig = await signer.signTypedData(td);
    expect(await recoverTypedDataAddress({ ...td, signature: sig })).toBe(signer.address);
    expect(permitPayload(td, sig)).toEqual({
      token: USDC,
      owner: signer.address,
      spender: AGENT,
      value: '40000000',
      nonce: '3',
      deadline: '1700001800',
      signature: sig,
    });
  });
});

describe('buy body + client', () => {
  const auth = { owner: signer.address, message: 'm', signature: '0x00' as Hex };
  it('includes a valid handle only', () => {
    expect(isAgentHandle('alice')).toBe(true);
    expect(buildBuyBody({ asset: 'GOOGL', notionalUsd: 50, handle: 'Alice', auth })).toEqual({
      asset: 'GOOGL',
      side: 'buy',
      notionalUsd: 50,
      chain: 'base',
      handle: 'alice',
      auth,
    });
    expect(
      buildBuyBody({ asset: 'GOOGL', notionalUsd: 50, handle: 'a!', auth }).handle,
    ).toBeUndefined();
  });
  it('POSTs /v1/buy', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"steps":{}}', { status: 200 }));
    const body = buildBuyBody({ asset: 'GOOGL', notionalUsd: 50, auth });
    await createBuyClient('https://a', f).buy(body);
    expect(f.mock.calls[0]![0]).toBe('https://a/v1/buy');
    expect(JSON.parse(f.mock.calls[0]![1].body)).toEqual(body);
  });
});

describe('buyStepRows', () => {
  const res = (steps: BuyResponse['steps'], extra: Partial<BuyResponse> = {}): BuyResponse => ({
    owner: signer.address,
    vault: VAULT,
    chain: 'base',
    steps,
    ...extra,
  });
  it('renders the happy path with links', () => {
    const rows = buyStepRows(
      res(
        {
          vault: { status: 'sent', txHash: '0x1' },
          ens: {
            status: 'sent',
            name: 'p1234.phluxtrade.eth',
            ensUrl: 'https://app.ens.domains/p1234.phluxtrade.eth',
          },
          fund: { status: 'sent', txHash: '0xf' },
          trade: { status: 'sent', txHash: '0xt' },
        },
        { decision: 'execute' },
      ),
      50,
      40,
    );
    expect(rows.map((r) => [r.tone, r.title])).toEqual([
      ['ok', 'Vault ready'],
      ['ok', 'Vault name p1234.phluxtrade.eth'],
      ['ok', '$40 moved into your vault'],
      ['ok', 'Trade sent: $50'],
    ]);
    expect(rows[0]!.link?.href).toBe(`https://basescan.org/address/${VAULT}`);
    expect(rows[2]!.link?.href).toBe('https://basescan.org/tx/0xf');
    expect(rows[3]!.link?.href).toBe('https://basescan.org/tx/0xt');
  });
  it('gives neutral notes for skipped / dry-run and reasons when blocked', () => {
    const rows = buyStepRows(
      res(
        {
          vault: { status: 'done' },
          ens: { status: 'skipped' },
          fund: { status: 'skipped' },
          trade: { status: 'skipped' },
        },
        { decision: 'reject', reasons: ['over the per-trade cap'] },
      ),
      50,
    );
    expect(rows[1]).toMatchObject({ tone: 'neutral', notes: ['Not registered.'] });
    expect(rows[2]).toMatchObject({ tone: 'neutral', notes: ['Vault already had enough cash.'] });
    expect(rows[3]).toMatchObject({
      tone: 'bad',
      title: 'Trade blocked',
      notes: ['over the per-trade cap'],
    });
    const sim = buyStepRows(
      res({ trade: { status: 'dry-run' }, ens: { status: 'dry-run' } }, { decision: 'execute' }),
      50,
    );
    expect(sim.map((r) => r.title)).toEqual([
      'Vault name',
      'Trade simulated (live trading is off)',
    ]);
    expect(sim[0]!.notes).toEqual(['Live ENS registration is off.']);
    const err = buyStepRows(res({ fund: { status: 'error', message: 'permit expired' } }), 50);
    expect(err[0]).toMatchObject({ tone: 'bad', notes: ['permit expired'] });
  });
});

describe('account view', () => {
  it('lists every vault chain with status and explorer link', () => {
    const rows = vaultRows({ vault: VAULT, deployed: { base: true } });
    expect(rows.map((r) => r.chain)).toEqual(['base', 'robinhood', 'arbitrum']);
    expect(rows[0]).toMatchObject({
      deployed: true,
      href: `https://basescan.org/address/${VAULT}`,
    });
    expect(vaultRows(undefined).every((r) => r.href === null && !r.deployed)).toBe(true);
    expect(hasVault({ deployed: { base: false } })).toBe(false);
    expect(hasVault({ deployed: { arbitrum: true } })).toBe(true);
  });
});
