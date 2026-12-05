import { describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { decodeFunctionData, type Address, type Hex } from 'viem';
import {
  AuthError,
  NonceStore,
  accountFor,
  mirrorEvmAlias,
  openAccount,
  planCreateVaults,
  vaultConfig,
  DEFAULT_VAULT_FACTORY,
  FACTORY_ABI,
  predictOffline,
  predictVault,
  resolveOwner,
  tradeIntent,
  verifyOwnerAuth,
} from '../../src/accounts';
import {
  AGENT,
  FACTORY,
  NOW,
  VAULT,
  accountDeps,
  chainMock,
  pipelineDeps,
  signed,
} from './helpers';

describe('OwnerAuth', () => {
  it('accepts a fresh signature once, then refuses the replay', async () => {
    const auth = await signed('open');
    const nonces = new NonceStore();
    expect(await verifyOwnerAuth(auth, 'open', { nonces, now: NOW })).toBe(auth.owner);
    await expect(verifyOwnerAuth(auth, 'open', { nonces, now: NOW })).rejects.toMatchObject({
      code: 'replayed',
    });
  });

  it('refuses expired, wrong-action, tampered and foreign signatures', async () => {
    const nonces = new NonceStore();
    const old = await signed('open', undefined, NOW - 6 * 60_000);
    await expect(verifyOwnerAuth(old, 'open', { nonces, now: NOW })).rejects.toMatchObject({
      code: 'expired',
    });
    const a = await signed('open');
    await expect(verifyOwnerAuth(a, 'intent', { nonces, now: NOW })).rejects.toMatchObject({
      code: 'bad_message',
    });
    const other = await signed('open');
    await expect(
      verifyOwnerAuth({ ...a, signature: other.signature }, 'open', { nonces, now: NOW }),
    ).rejects.toMatchObject({ code: 'bad_signature' });
    await expect(
      verifyOwnerAuth({ ...a, message: a.message + 'x' }, 'open', { nonces, now: NOW }),
    ).rejects.toBeInstanceOf(AuthError);
  });
});

describe('resolveOwner (x402 payer)', () => {
  const alias = '0x4444444444444444444444444444444444444444' as Address;
  const deps = (evm: Address | null) => ({
    nonces: new NonceStore(),
    evmAlias: async () => evm,
    now: NOW,
  });

  it('ECDSA payer → its EVM alias', async () => {
    expect(
      await resolveOwner(
        { kind: 'x402', payer: '0.0.42', network: 'hedera:mainnet' },
        'open',
        deps(alias),
      ),
    ).toBe(alias);
  });
  it('ED25519 payer needs an owner signature', async () => {
    await expect(
      resolveOwner({ kind: 'x402', payer: '0.0.42' }, 'open', deps(null)),
    ).rejects.toMatchObject({
      code: 'no_evm_alias',
    });
    const auth = await signed('open');
    expect(
      await resolveOwner({ kind: 'x402', payer: '0.0.42', owner: auth }, 'open', deps(null)),
    ).toBe(auth.owner);
  });
  it('payer alias that differs from the signed owner → 403', async () => {
    const auth = await signed('open');
    await expect(
      resolveOwner({ kind: 'x402', payer: '0.0.42', owner: auth }, 'open', deps(alias)),
    ).rejects.toMatchObject({ code: 'payer_mismatch', status: 403 });
  });
  it('EVM rail: the payer address is the owner (no mirror call)', async () => {
    const evmAlias = vi.fn();
    const d = { nonces: new NonceStore(), evmAlias, now: NOW };
    const payer = alias.toLowerCase();
    expect(await resolveOwner({ kind: 'x402', payer, network: 'eip155:8453' }, 'open', d)).toBe(
      alias,
    );
    expect(evmAlias).not.toHaveBeenCalled();
    const auth = await signed('open');
    await expect(
      resolveOwner({ kind: 'x402', payer, network: 'eip155:8453', owner: auth }, 'open', d),
    ).rejects.toMatchObject({ code: 'payer_mismatch' });
  });
  it('unknown rail without auth → no_evm_alias', async () => {
    await expect(
      resolveOwner({ kind: 'x402', payer: 'abc', network: 'solana:x' }, 'open', deps(alias)),
    ).rejects.toMatchObject({ code: 'no_evm_alias' });
  });
  it('mirror lookup reads evm_address and ignores long-zero addresses', async () => {
    const f = (evm: string | null) =>
      (async () => new Response(JSON.stringify({ evm_address: evm }))) as unknown as typeof fetch;
    expect(await mirrorEvmAlias('mainnet', f(alias.toLowerCase()))('0.0.1')).toBe(alias);
    expect(
      await mirrorEvmAlias('mainnet', f('0x0000000000000000000000000000000000a7b0c3'))('0.0.1'),
    ).toBeNull();
  });
});

describe('vault', () => {
  it('offline CREATE2 prediction matches the factory formula and skips RPC', async () => {
    const hash = `0x${'ab'.repeat(32)}` as Hex;
    const chain = chainMock();
    const owner = privateKeyToAccount(generatePrivateKey()).address;
    const a = await predictVault(owner, { factory: FACTORY, initCodeHash: hash }, chain);
    expect(a).toBe(predictOffline(FACTORY, owner, hash));
    expect(chain.predict).not.toHaveBeenCalled();
    expect(await predictVault(owner, {}, chain)).toBeNull();
  });

  it('plans an unsigned createVault(owner, agent) for the owner on chains without a vault', () => {
    const deployed = { base: true, robinhood: false, arbitrum: false };
    const plans = planCreateVaults(VAULT, ['arbitrum', 'base'], deployed, {
      factory: FACTORY,
      agent: AGENT,
    });
    expect(plans.map((p) => p.status)).toEqual(['sign', 'exists']);
    expect(plans[0]).toMatchObject({ from: VAULT, to: FACTORY, chainId: 42161, value: '0' });
    const call = decodeFunctionData({ abi: FACTORY_ABI, data: plans[0]!.data! });
    expect(call).toEqual({ functionName: 'createVault', args: [VAULT, AGENT] });
    const none = planCreateVaults(VAULT, ['robinhood'], deployed, { factory: FACTORY });
    expect(none[0]).toMatchObject({ status: 'not-configured' });
    expect(none[0]!.note).toMatch(/PHLUX_AGENT_ADDRESS/);
  });

  it('vaultConfig: live factory by default; agent from PHLUX_AGENT_ADDRESS, else AGENT_PRIVATE_KEY', () => {
    expect(vaultConfig({})).toEqual({ factory: DEFAULT_VAULT_FACTORY });
    expect(DEFAULT_VAULT_FACTORY).toBe('0x29280D2DB68C4Ed9087C1f5DA64876c030A01199');
    const key = generatePrivateKey();
    expect(vaultConfig({ AGENT_PRIVATE_KEY: key })).toMatchObject({
      agent: privateKeyToAccount(key).address,
      agentSource: 'AGENT_PRIVATE_KEY',
    });
    expect(
      vaultConfig({
        AGENT_PRIVATE_KEY: key,
        PHLUX_AGENT_ADDRESS: AGENT,
        VAULT_FACTORY_ADDRESS: VAULT,
      }),
    ).toMatchObject({ factory: VAULT, agent: AGENT, agentSource: 'PHLUX_AGENT_ADDRESS' });
  });
});

describe('accounts core', () => {
  it('accountFor → vault + deployed chains', async () => {
    const owner = privateKeyToAccount(generatePrivateKey()).address;
    expect(await accountFor(owner, accountDeps())).toEqual({
      owner,
      vault: VAULT,
      deployed: { base: true, robinhood: false, arbitrum: false },
    });
  });

  it('accountFor falls back to the owner → name lookup (survives cold starts)', async () => {
    const owner = privateKeyToAccount(generatePrivateKey()).address;
    const findName = vi.fn(async () => 'alice.phluxtrade.eth');
    const acct = await accountFor(owner, accountDeps({ findName }));
    expect(acct.ens).toBe('alice.phluxtrade.eth');
    expect(findName).toHaveBeenCalledWith(owner);
    const down = await accountFor(
      owner,
      accountDeps({ findName: () => Promise.reject(new Error('rpc')) }),
    );
    expect(down.ens).toBeUndefined();
  });

  it('openAccount plans missing vaults and a dry-run ENS record set pointing at the vault', async () => {
    const owner = privateKeyToAccount(generatePrivateKey()).address;
    const client = {
      getEnsText: vi.fn(async () => null),
      getEnsAddress: vi.fn(async () => null),
      getEnsResolver: vi.fn(async () => '0x5555555555555555555555555555555555555555' as Address),
      readContract: vi.fn(),
    };
    const d = accountDeps({ ens: { client, env: {} } });
    const r = await openAccount(owner, { handle: 'bot-one' }, d);
    expect(r.vaults.map((v) => [v.chain, v.status])).toEqual([
      ['base', 'exists'],
      ['robinhood', 'sign'],
      ['arbitrum', 'sign'],
    ]);
    expect(r.agent).toEqual({ address: AGENT, source: 'config' });
    expect(r.ens).toMatchObject({ name: 'bot-one.phluxtrade.eth', live: false });
    expect((r.ens as { records: { addresses: object } }).records.addresses).toEqual({
      base: VAULT,
      robinhood: VAULT,
      arbitrum: VAULT,
    });
    expect(d.handles!.get(owner.toLowerCase())).toBe('bot-one');
  });
});

describe('tradeIntent', () => {
  const owner = '0x6666666666666666666666666666666666666666' as Address;

  it('quotes with the owner vault and calls the injected executor on execute', async () => {
    const cash = vi.fn(async () => ({ base: 1000 }));
    const execute = vi.fn(async () => ({ status: 'dry-run' as const }));
    const r = await tradeIntent(owner, { asset: 'googl', side: 'buy', notionalUsd: 50 }, execute, {
      ...accountDeps(),
      pipeline: pipelineDeps({ cash }),
    });
    expect(cash).toHaveBeenCalledWith(VAULT);
    expect(r.decision).toBe('execute');
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ owner, vault: VAULT, chain: 'base', asset: 'GOOGL' }),
    );
    expect(r.execution).toEqual({ status: 'dry-run' });
  });

  it('parses text deterministically; over-cap trades are not executed', async () => {
    const execute = vi.fn();
    const r = await tradeIntent(owner, { text: 'buy $5000 of GOOGL' }, execute, {
      ...accountDeps(),
      llm: null,
      pipeline: pipelineDeps(),
    });
    expect(r.intent).toMatchObject({ asset: 'GOOGL', side: 'buy', notionalUsd: 5000 });
    expect(r.decision).not.toBe('execute');
    expect(r.execution).toMatchObject({ status: 'skipped' });
    expect(execute).not.toHaveBeenCalled();
  });
});
