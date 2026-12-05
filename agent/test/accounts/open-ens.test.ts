import { describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Address, Hex } from 'viem';
import { openAccount } from '../../src/accounts';
import { RegistrationLimiter, maxPerDay } from '../../src/ens/limits';
import { accountDeps, VAULT } from './helpers';

const RESOLVER = '0x5555555555555555555555555555555555555555' as Address;
const TX = `0x${'ab'.repeat(32)}` as Hex;
const newOwner = () => privateKeyToAccount(generatePrivateKey()).address;

function ensDeps(opts: { live?: boolean; taken?: boolean; sendFails?: boolean } = {}) {
  const sendTransaction = vi.fn(async () => {
    if (opts.sendFails) throw new Error('insufficient funds');
    return TX;
  });
  return {
    sendTransaction,
    ens: {
      env: opts.live ? { ENS_REGISTER_LIVE: 'true' } : {},
      client: {
        getEnsText: vi.fn(async () =>
          opts.taken ? '0x0000000000000000000000000000000000000001' : null,
        ),
        getEnsAddress: vi.fn(async () => null),
        getEnsResolver: vi.fn(async () => RESOLVER),
        readContract: vi.fn(async () => true), // hasRootRoles
      },
      wallet: { account: { address: RESOLVER }, sendTransaction },
    },
  };
}

describe('openAccount registers the ENS name', () => {
  it('live + handle → sent, records point at the vault, vault txs still returned', async () => {
    const owner = newOwner();
    const { ens, sendTransaction } = ensDeps({ live: true });
    const r = await openAccount(owner, { handle: 'alice' }, accountDeps({ ens: ens as never }));
    expect(r.ens).toMatchObject({
      status: 'sent',
      name: 'alice.phluxtrade.eth',
      txHash: TX,
      txUrl: `https://etherscan.io/tx/${TX}`,
      ensUrl: 'https://app.ens.domains/alice.phluxtrade.eth',
      records: { addresses: { ethereum: owner, base: VAULT, robinhood: VAULT, arbitrum: VAULT } },
    });
    expect(sendTransaction).toHaveBeenCalledOnce();
    expect(r.vaults.some((v) => v.status === 'sign')).toBe(true);
  });

  it('live off → dry-run record set, nothing broadcast', async () => {
    const { ens, sendTransaction } = ensDeps();
    const r = await openAccount(
      newOwner(),
      { handle: 'alice' },
      accountDeps({ ens: ens as never }),
    );
    expect(r.ens).toMatchObject({ status: 'dry-run', live: false, to: RESOLVER });
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it('name already registered → taken, and the owner keeps their daily slot', async () => {
    const owner = newOwner();
    const limiter = new RegistrationLimiter(10);
    const taken = ensDeps({ live: true, taken: true });
    const r = await openAccount(
      owner,
      { handle: 'alice' },
      accountDeps({ ens: taken.ens as never, ensLimiter: limiter }),
    );
    expect(r.ens).toMatchObject({ status: 'taken', name: 'alice.phluxtrade.eth' });
    const ok = ensDeps({ live: true });
    const r2 = await openAccount(
      owner,
      { handle: 'alice2' },
      accountDeps({ ens: ok.ens as never, ensLimiter: limiter }),
    );
    expect(r2.ens).toMatchObject({ status: 'sent' });
  });

  it('rate limits: one live registration per owner per day, then a global cap', async () => {
    const { ens, sendTransaction } = ensDeps({ live: true });
    const d = accountDeps({ ens: ens as never, ensLimiter: new RegistrationLimiter(2) });
    const owner = newOwner();
    expect((await openAccount(owner, { handle: 'alice' }, d)).ens?.status).toBe('sent');
    const again = await openAccount(owner, { handle: 'alice2' }, d);
    expect(again.ens).toMatchObject({ status: 'limited', name: 'alice2.phluxtrade.eth' });
    expect(again.vaults.length).toBe(3);
    expect((await openAccount(newOwner(), { handle: 'bobby' }, d)).ens?.status).toBe('sent');
    expect((await openAccount(newOwner(), { handle: 'carol' }, d)).ens?.status).toBe('limited');
    expect(sendTransaction).toHaveBeenCalledTimes(2);
  });

  it('an ENS error does not fail the account call: vault txs are still returned', async () => {
    const { ens } = ensDeps({ live: true, sendFails: true });
    const r = await openAccount(
      newOwner(),
      { handle: 'alice' },
      accountDeps({ ens: ens as never }),
    );
    expect(r.ens).toMatchObject({
      status: 'error',
      message: expect.stringContaining('insufficient funds'),
    });
    expect(r.vaults.map((v) => v.status)).toEqual(['exists', 'sign', 'sign']);
  });

  it('ENS_MAX_REGISTRATIONS_PER_DAY defaults to 10', () => {
    expect(maxPerDay({})).toBe(10);
    expect(maxPerDay({ ENS_MAX_REGISTRATIONS_PER_DAY: '3' })).toBe(3);
    expect(maxPerDay({ ENS_MAX_REGISTRATIONS_PER_DAY: 'x' })).toBe(10);
  });
});
