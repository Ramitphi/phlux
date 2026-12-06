import { describe, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { BuyError, authenticate, defaultHandle, oneClickBuy, type BuyRequest } from '../../src/buy';
import { decodeFunctionData, parseSignature } from 'viem';
import { PERMIT_ABI, clearPermitDomains, permitCalldata } from '../../src/buy/permit';
import { RegistrationLimiter } from '../../src/ens/limits';
import { pipelineDeps } from '../accounts/helpers';
import { signed } from '../accounts/helpers';
import {
  ADMIN_KEY,
  AGENT_KEY,
  NOW,
  VAULT,
  buyDeps,
  ensClient,
  mockRpc,
  signPermit,
} from './helpers';

const req = (over: Partial<BuyRequest> = {}): BuyRequest => ({
  asset: 'GOOGL',
  side: 'buy',
  notionalUsd: 50,
  chain: 'base',
  ...over,
});

describe('authenticate (the one signature)', () => {
  it('a valid permit authenticates its signer', async () => {
    clearPermitDomains();
    const permit = await signPermit();
    const { deps } = buyDeps();
    expect(await authenticate(req({ permit }), deps)).toBe(permit.owner);
  });

  it('rejects a permit for another spender, an expired one, or a forged signature', async () => {
    const { deps } = buyDeps();
    const other = privateKeyToAccount(generatePrivateKey()).address;
    await expect(
      authenticate(req({ permit: await signPermit(undefined, { spender: other }) }), deps),
    ).rejects.toMatchObject({ code: 'permit_wrong_spender', status: 401 });
    await expect(
      authenticate(req({ permit: await signPermit(undefined, { deadline: 1n }) }), deps),
    ).rejects.toMatchObject({ code: 'permit_expired' });
    const p = await signPermit();
    await expect(authenticate(req({ permit: { ...p, value: '1' } }), deps)).rejects.toMatchObject({
      code: 'permit_bad_signature',
    });
  });

  it('rejects a permit for another token or a stale nonce; splits the signature into v/r/s', async () => {
    const { deps } = buyDeps();
    const p = await signPermit();
    await expect(authenticate(req({ permit: { ...p, token: VAULT } }), deps)).rejects.toMatchObject(
      { code: 'permit_wrong_token' },
    );
    await expect(
      authenticate(req({ permit: await signPermit(undefined, { nonce: 5n }) }), deps),
    ).rejects.toMatchObject({ code: 'permit_nonce_mismatch', status: 400 });
    const { r, s, v } = parseSignature(p.signature!);
    const call = decodeFunctionData({ abi: PERMIT_ABI, data: permitCalldata(p) });
    expect(call.args).toEqual([
      p.owner,
      p.spender,
      BigInt(p.value),
      BigInt(p.deadline),
      Number(v),
      r,
      s,
    ]);
  });

  it('accepts v, r, s instead of signature, and token/nonce may be omitted', async () => {
    const { deps } = buyDeps();
    const p = await signPermit();
    const { r, s, v } = parseSignature(p.signature!);
    const split = {
      owner: p.owner,
      spender: p.spender,
      value: p.value,
      deadline: p.deadline,
      v: Number(v),
      r,
      s,
    };
    expect(await authenticate(req({ permit: split }), deps)).toBe(p.owner);
  });

  it('accepts an OwnerAuth for intent instead; nothing at all is 401', async () => {
    const { deps } = buyDeps();
    const auth = await signed('intent');
    expect(await authenticate(req({ auth }), deps)).toBe(auth.owner);
    await expect(authenticate(req(), deps)).rejects.toBeInstanceOf(BuyError);
  });
});

describe('oneClickBuy', () => {
  it('all gates off: every step returns its plan; nothing is sent', async () => {
    const permit = await signPermit();
    const { rpc, send } = mockRpc();
    const { deps, execute, ensSend } = buyDeps({ rpc });
    const r = await oneClickBuy(permit.owner, req({ permit }), deps);
    expect(r.vault).toBe(VAULT);
    expect(r.steps.vault).toMatchObject({ status: 'dry-run', plan: { data: expect.any(String) } });
    expect(r.steps.ens).toMatchObject({
      status: 'dry-run',
      name: `${defaultHandle(permit.owner)}.phluxtrade.eth`,
      records: {
        addresses: { ethereum: permit.owner, base: VAULT, robinhood: VAULT, arbitrum: VAULT },
      },
    });
    expect(r.steps.fund).toMatchObject({ status: 'dry-run', amount: '50000000' });
    expect(r.steps.trade).toMatchObject({ status: 'skipped', message: 'vault not deployed yet' });
    expect(r.decision).toBe('execute');
    expect(send).not.toHaveBeenCalled();
    expect(ensSend).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('default handle is "p" + the first 8 hex of the owner', () => {
    expect(defaultHandle('0xAbCdEf0123456789000000000000000000000000')).toBe('pabcdef01');
  });

  it('VAULTS_LIVE: the admin key sends createVault; trade then runs (dry run by default)', async () => {
    const permit = await signPermit();
    const { rpc, send } = mockRpc({ cash: 10n ** 9n });
    const { deps, execute } = buyDeps({
      rpc,
      env: { VAULTS_LIVE: 'true', FACTORY_ADMIN_PRIVATE_KEY: ADMIN_KEY },
    });
    const r = await oneClickBuy(permit.owner, req({ permit }), deps);
    expect(r.steps.vault).toMatchObject({
      status: 'sent',
      txUrl: expect.stringContaining('basescan.org/tx/'),
    });
    expect(send.mock.calls[0]![1]).toBe(ADMIN_KEY);
    expect(r.steps.fund).toMatchObject({ status: 'skipped' });
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ vault: VAULT, chain: 'base', dryRun: true }),
    );
  });

  it('VAULTS_LIVE without an admin key, or a reverting createVault, stops the flow', async () => {
    const permit = await signPermit();
    const noKey = buyDeps({ rpc: mockRpc().rpc, env: { VAULTS_LIVE: 'true' } });
    const r = await oneClickBuy(permit.owner, req({ permit }), noKey.deps);
    expect(r.steps.vault.status).toBe('error');
    expect(r.steps.fund).toMatchObject({ status: 'skipped', message: 'not reached' });
    expect(r.reasons[0]).toMatch(/stopped at vault/);

    const reverts = buyDeps({
      rpc: mockRpc({ sendFails: '0x' }).rpc,
      env: { VAULTS_LIVE: 'true', FACTORY_ADMIN_PRIVATE_KEY: ADMIN_KEY },
    });
    const r2 = await oneClickBuy(permit.owner, req({ permit }), reverts.deps);
    expect(r2.steps.vault).toMatchObject({ status: 'error', message: /createVault failed/ });
    expect(reverts.execute).not.toHaveBeenCalled();
  });

  it('EXECUTE_LIVE: the agent sends permit + transferFrom for the shortfall, then trades', async () => {
    const permit = await signPermit();
    const { rpc, send } = mockRpc({ deployed: true, cash: 20_000_000n });
    const { deps, execute } = buyDeps({ rpc, env: { EXECUTE_LIVE: 'true' } });
    const r = await oneClickBuy(permit.owner, req({ permit, dryRun: false }), deps);
    expect(r.steps.vault.status).toBe('done');
    expect(r.steps.fund).toMatchObject({ status: 'sent', amount: '30000000' });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.every((c) => c[1] === AGENT_KEY)).toBe(true);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false }));
  });

  it('skips the permit call when an earlier permit already left enough allowance', async () => {
    const permit = await signPermit();
    const { rpc, send } = mockRpc({ deployed: true, allowance: 10n ** 12n });
    const { deps } = buyDeps({ rpc, env: { EXECUTE_LIVE: 'true' } });
    await oneClickBuy(permit.owner, req({ permit }), deps);
    expect(send).toHaveBeenCalledTimes(1); // transferFrom only
  });

  it('auth without a permit: fine when the vault holds the cash, a hard stop when it does not', async () => {
    const auth = await signed('intent');
    const rich = buyDeps({ rpc: mockRpc({ deployed: true, cash: 10n ** 9n }).rpc });
    const ok = await oneClickBuy(auth.owner, req({ auth }), rich.deps);
    expect(ok.steps.fund.status).toBe('skipped');
    expect(rich.execute).toHaveBeenCalled();

    // WP-49: the funds check now refuses up front (400) instead of failing at the fund step.
    const poor = buyDeps({ rpc: mockRpc({ deployed: true }).rpc });
    await expect(oneClickBuy(auth.owner, req({ auth }), poor.deps)).rejects.toMatchObject({
      code: 'insufficient_funds',
      status: 400,
      message: /sign a USDC permit/,
    });
    expect(poor.execute).not.toHaveBeenCalled();
  });

  it('trade dryRun defaults to the EXECUTE_LIVE switch; an explicit dryRun:true still simulates', async () => {
    const auth = await signed('intent', generatePrivateKey(), NOW, 'nonce00001');
    const rich = () => mockRpc({ deployed: true, cash: 10n ** 9n }).rpc;
    const off = buyDeps({ rpc: rich() });
    await oneClickBuy(auth.owner, req(), off.deps);
    expect(off.execute).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
    const on = buyDeps({ rpc: rich(), env: { EXECUTE_LIVE: 'true' } });
    await oneClickBuy(auth.owner, req(), on.deps);
    expect(on.execute).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false }));
    await oneClickBuy(auth.owner, req({ dryRun: true }), on.deps);
    expect(on.execute).toHaveBeenLastCalledWith(expect.objectContaining({ dryRun: true }));
  });

  it('VAULTS_MAX_PER_DAY: over the cap, the vault step is skipped and nothing is sent', async () => {
    const { rpc, send } = mockRpc({ cash: 10n ** 9n });
    const { deps } = buyDeps({
      rpc,
      env: { VAULTS_LIVE: 'true', FACTORY_ADMIN_PRIVATE_KEY: ADMIN_KEY },
      vaultLimiter: new RegistrationLimiter(1),
    });
    const a = privateKeyToAccount(generatePrivateKey()).address;
    const b = privateKeyToAccount(generatePrivateKey()).address;
    expect((await oneClickBuy(a, req(), deps)).steps.vault.status).toBe('sent');
    const r = await oneClickBuy(b, req(), deps);
    expect(r.steps.vault).toMatchObject({
      status: 'skipped',
      message: 'daily vault limit reached, try tomorrow',
    });
    expect(r.steps.trade).toMatchObject({ status: 'skipped' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a decision other than execute skips the trade', async () => {
    const auth = await signed('intent');
    const { deps, execute } = buyDeps({ rpc: mockRpc({ deployed: true, cash: 10n ** 9n }).rpc });
    const r = await oneClickBuy(auth.owner, req({ auth, notionalUsd: 5000 }), deps);
    expect(r.decision).not.toBe('execute');
    expect(r.steps.trade).toMatchObject({ status: 'skipped', message: /decision/ });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('oneClickBuy ENS step', () => {
  const live = { ENS_REGISTER_LIVE: 'true' };
  const rich = () => mockRpc({ deployed: true, cash: 10n ** 9n }).rpc;

  it('ENS_REGISTER_LIVE: registers <handle>.phluxtrade.eth with the agent key', async () => {
    const auth = await signed('intent');
    const { deps, ensSend } = buyDeps({ rpc: rich(), env: live });
    const r = await oneClickBuy(auth.owner, req({ auth, handle: 'alice' }), deps);
    expect(r.steps.ens).toMatchObject({
      status: 'sent',
      name: 'alice.phluxtrade.eth',
      ensUrl: 'https://app.ens.domains/alice.phluxtrade.eth',
    });
    expect(ensSend).toHaveBeenCalledOnce();
  });

  it('already registered to the owner → done; taken by someone else → skipped', async () => {
    const auth = await signed('intent');
    const mine = buyDeps({ rpc: rich(), env: live });
    mine.deps.ens!.client = ensClient(auth.owner);
    expect((await oneClickBuy(auth.owner, req({ auth }), mine.deps)).steps.ens.status).toBe('done');
    const taken = buyDeps({ rpc: rich(), env: live });
    taken.deps.ens!.client = ensClient('0x0000000000000000000000000000000000000001');
    const r = await oneClickBuy(auth.owner, req({ auth }), taken.deps);
    expect(r.steps.ens).toMatchObject({ status: 'skipped', message: /taken/ });
    expect(taken.ensSend).not.toHaveBeenCalled();
    expect(taken.execute).toHaveBeenCalled();
  });

  it('one name per owner: an existing name wins and the handle is ignored', async () => {
    const auth = await signed('intent');
    const { deps, ensSend } = buyDeps({ rpc: rich(), env: live });
    deps.findName = async () => 'first.phluxtrade.eth';
    const r = await oneClickBuy(auth.owner, req({ auth, handle: 'second' }), deps);
    expect(r.steps.ens).toMatchObject({ status: 'done', name: 'first.phluxtrade.eth' });
    expect(ensSend).not.toHaveBeenCalled();
  });

  it('no name and no handle → default p<8hex> handle', async () => {
    const auth = await signed('intent');
    const { deps } = buyDeps({ rpc: rich() });
    const r = await oneClickBuy(auth.owner, req({ auth }), deps);
    expect(r.steps.ens).toMatchObject({
      status: 'dry-run',
      name: `p${auth.owner.slice(2, 10).toLowerCase()}.phluxtrade.eth`,
    });
  });

  it('gas guard: one per owner per day, then the global cap', async () => {
    const limiter = new RegistrationLimiter(1);
    const a = await signed('intent', generatePrivateKey(), NOW, 'nonce00001');
    const { deps } = buyDeps({ rpc: rich(), env: live, ensLimiter: limiter });
    expect((await oneClickBuy(a.owner, req({ handle: 'alice' }), deps)).steps.ens.status).toBe(
      'sent',
    );
    const again = await oneClickBuy(a.owner, req({ handle: 'alice2' }), deps);
    expect(again.steps.ens).toMatchObject({ status: 'skipped', message: /per owner/ });
    const b = privateKeyToAccount(generatePrivateKey()).address;
    expect((await oneClickBuy(b, req({ handle: 'bobby' }), deps)).steps.ens).toMatchObject({
      status: 'skipped',
      message: /budget/,
    });
  });

  it('an ENS failure never blocks the trade and frees the slot', async () => {
    const auth = await signed('intent');
    const { deps, execute, ensSend } = buyDeps({ rpc: rich(), env: live });
    ensSend.mockRejectedValueOnce(new Error('insufficient funds'));
    const r = await oneClickBuy(auth.owner, req({ auth, handle: 'alice' }), deps);
    expect(r.steps.ens).toMatchObject({ status: 'error', message: /insufficient funds/ });
    expect(execute).toHaveBeenCalled();
    expect((await oneClickBuy(auth.owner, req({ handle: 'alice' }), deps)).steps.ens.status).toBe(
      'sent',
    );
  });
});

describe('oneClickBuy preflight (WP-49): decide before moving money', () => {
  const closed = () =>
    pipelineDeps({
      references: async () => [
        {
          id: 'chainlink',
          available: () => true,
          price: async (asset) => ({
            asset,
            price: 300,
            source: 'chainlink',
            updatedAt: new Date(NOW).toISOString(),
            marketOpen: false,
          }),
        },
      ],
    });
  const allLive = {
    VAULTS_LIVE: 'true',
    ENS_REGISTER_LIVE: 'true',
    EXECUTE_LIVE: 'true',
    FACTORY_ADMIN_PRIVATE_KEY: ADMIN_KEY,
  };

  it('market closed (decision wait): every step skipped, nothing read, signed or sent', async () => {
    const permit = await signPermit();
    const { rpc, send } = mockRpc();
    const { deps, execute, ensSend } = buyDeps({ rpc, env: allLive, pipeline: closed() });
    const r = await oneClickBuy(permit.owner, req({ permit }), deps);
    expect(r.decision).toBe('wait');
    expect(r.reasons.join(' ')).toMatch(/market closed/i);
    for (const s of Object.values(r.steps))
      expect(s).toMatchObject({ status: 'skipped', message: 'market closed: nothing was moved' });
    expect(send).not.toHaveBeenCalled(); // no createVault, permit or transferFrom
    expect(ensSend).not.toHaveBeenCalled(); // no ENS registration
    expect(execute).not.toHaveBeenCalled();
    expect(rpc.read).not.toHaveBeenCalledWith(
      'base',
      expect.objectContaining({ functionName: 'balanceOf' }),
    );
  });

  it('escalate (over maxTradeUsdc): skipped with the decision named, nothing sent', async () => {
    const permit = await signPermit();
    const { rpc, send } = mockRpc();
    const { deps, ensSend } = buyDeps({ rpc, env: allLive });
    const r = await oneClickBuy(permit.owner, req({ permit, notionalUsd: 5000 }), deps);
    expect(r.decision).toBe('escalate');
    expect(r.steps.vault).toMatchObject({ status: 'skipped', message: /decision: escalate/ });
    expect(send).not.toHaveBeenCalled();
    expect(ensSend).not.toHaveBeenCalled();
  });

  it('no live quote row on the requested chain: skipped, nothing sent', async () => {
    const permit = await signPermit();
    const { rpc, send } = mockRpc();
    const { deps } = buyDeps({ rpc, env: allLive });
    const r = await oneClickBuy(permit.owner, req({ permit, chain: 'robinhood' }), deps);
    expect(r.steps.fund).toMatchObject({
      status: 'skipped',
      message: /no live quote on robinhood/,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('permit but wallet + vault < notional: 400 insufficient_funds before createVault/ENS', async () => {
    const permit = await signPermit();
    const { rpc, send } = mockRpc({ ownerCash: 10_000_000n, cash: 5_000_000n });
    const { deps, execute, ensSend } = buyDeps({ rpc, env: allLive });
    await expect(oneClickBuy(permit.owner, req({ permit }), deps)).rejects.toMatchObject({
      code: 'insufficient_funds',
      status: 400,
      message: /wallet \$10\.00 \+ vault \$5\.00 < \$50\.00/,
    });
    expect(send).not.toHaveBeenCalled();
    expect(ensSend).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('a permit smaller than the shortfall: 400 permit_too_small, nothing sent', async () => {
    const permit = await signPermit(undefined, { value: 1_000_000n });
    const { rpc, send } = mockRpc();
    const { deps } = buyDeps({ rpc, env: allLive });
    await expect(oneClickBuy(permit.owner, req({ permit }), deps)).rejects.toMatchObject({
      code: 'permit_too_small',
      status: 400,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('happy path, all live: createVault, ENS, permit + transferFrom, then trade', async () => {
    const permit = await signPermit();
    const { rpc, send } = mockRpc();
    const { deps, execute, ensSend } = buyDeps({ rpc, env: allLive });
    const r = await oneClickBuy(permit.owner, req({ permit, handle: 'alice' }), deps);
    expect(r.decision).toBe('execute');
    expect(r.steps.vault.status).toBe('sent');
    expect(r.steps.ens.status).toBe('sent');
    expect(r.steps.fund).toMatchObject({ status: 'sent', amount: '50000000' });
    expect(send).toHaveBeenCalledTimes(3); // createVault, permit, transferFrom
    expect(ensSend).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ chain: 'base', dryRun: false, venue: expect.any(String) }),
    );
  });
});
