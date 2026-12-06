import { describe, expect, it } from 'vitest';
import { decodeFunctionData, parseSignature } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { authenticate, oneClickBuy, type BuyRequest } from '../../src/buy';
import { createBuyApp } from '../../src/api/buy';
import { EIP3009_ABI } from '../../src/buy/eip3009';
import { clearPermitDomains } from '../../src/buy/permit';
import type { Quote, QuoteRequest, Venue } from '@phlux/config';
import { pipelineDeps } from '../accounts/helpers';
import {
  ADMIN_KEY,
  AGENT_KEY,
  NOW,
  USDC,
  VAULT,
  buyDeps,
  mockRpc,
  signAuthorization,
  signPermit,
} from './helpers';

const req = (over: Partial<BuyRequest> = {}): BuyRequest => ({
  asset: 'GOOGL',
  side: 'buy',
  notionalUsd: 50,
  chain: 'base',
  ...over,
});
const allLive = {
  VAULTS_LIVE: 'true',
  ENS_REGISTER_LIVE: 'true',
  EXECUTE_LIVE: 'true',
  FACTORY_ADMIN_PRIVATE_KEY: ADMIN_KEY,
};
const nowSec = BigInt(Math.floor(NOW / 1000));

describe('EIP-3009 authorization (WP-52)', () => {
  it('authenticates its signer (signature or v/r/s); a forged, wrong-token one is refused', async () => {
    clearPermitDomains();
    const { deps } = buyDeps();
    const a = await signAuthorization();
    expect(await authenticate(req({ authorization: a }), deps)).toBe(a.from);
    const { v, r, s } = parseSignature(a.signature!);
    const split = { ...a, signature: undefined, v: Number(v), r, s };
    expect(await authenticate(req({ authorization: split }), deps)).toBe(a.from);
    await expect(
      authenticate(req({ authorization: { ...a, value: '1' } }), deps),
    ).rejects.toMatchObject({ code: 'authorization_bad_signature', status: 401 });
    await expect(
      authenticate(req({ authorization: { ...a, token: VAULT } }), deps),
    ).rejects.toMatchObject({ code: 'authorization_wrong_token', status: 400 });
  });

  it('is preferred over a permit when both are sent', async () => {
    const { deps } = buyDeps();
    const a = await signAuthorization();
    const permit = await signPermit(); // a different signer
    expect(await authenticate(req({ authorization: a, permit }), deps)).toBe(a.from);
  });

  const rejects = async (
    over: Parameters<typeof signAuthorization>[1],
    code: string,
    rpcOver = {},
  ) => {
    const a = await signAuthorization(undefined, over);
    const { rpc, send } = mockRpc(rpcOver);
    const { deps, ensSend, execute } = buyDeps({ rpc, env: allLive });
    await expect(oneClickBuy(a.from, req({ authorization: a }), deps)).rejects.toMatchObject({
      code,
      status: 400,
    });
    expect(send).not.toHaveBeenCalled();
    expect(ensSend).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  };

  it('400 before any on-chain step: wrong recipient, expired, used nonce, too small, no funds', async () => {
    const other = privateKeyToAccount(generatePrivateKey()).address;
    await rejects({ to: other }, 'wrong_recipient');
    await rejects({ validBefore: nowSec + 30n }, 'authorization_expired');
    await rejects({ validAfter: nowSec + 600n }, 'authorization_expired');
    await rejects({}, 'authorization_used', { authUsed: true });
    await rejects({ value: 10_000_000n }, 'authorization_too_small');
    await rejects({}, 'insufficient_funds', { ownerCash: 49_000_000n, cash: 10_000_000n });
  });

  it('happy path, all live: createVault, ENS, then ONE transferWithAuthorization (no permit/transferFrom)', async () => {
    const a = await signAuthorization();
    const { rpc, send } = mockRpc();
    const { deps, execute } = buyDeps({ rpc, env: allLive });
    const r = await oneClickBuy(a.from, req({ authorization: a, handle: 'alice' }), deps);
    expect(r.steps.vault.status).toBe('sent');
    expect(r.steps.fund).toMatchObject({ status: 'sent', amount: '50000000' });
    expect(send).toHaveBeenCalledTimes(2); // createVault, transferWithAuthorization
    const [, key, tx] = send.mock.calls[1]!;
    expect(key).toBe(AGENT_KEY);
    expect(tx.to).toBe(USDC);
    const call = decodeFunctionData({ abi: EIP3009_ABI, data: tx.data });
    expect(call.functionName).toBe('transferWithAuthorization');
    expect(call.args.slice(0, 6)).toEqual([
      a.from,
      VAULT,
      50_000_000n,
      0n,
      BigInt(a.validBefore),
      a.nonce,
    ]);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false }));
  });

  const USDG = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168' as const;
  const usdgDomain = {
    name: 'Global Dollar',
    version: '1',
    chainId: 4663,
    verifyingContract: USDG,
  };
  const robinhoodVenue: Venue = {
    kind: 'uniswap',
    supports: (c) => c === 'robinhood',
    quote: async (q: QuoteRequest): Promise<Quote> => ({
      venue: 'uniswap',
      chain: q.token.chain,
      token: q.token,
      side: q.side,
      amountIn: q.amountIn,
      amountOut: '1',
      avgPrice: 300,
      gasUsd: 0.01,
      quotedAt: new Date(NOW).toISOString(),
    }),
  };

  it('robinhood/USDG: signed on the USDG domain, vault + transfer on robinhood with the agent key', async () => {
    const a = await signAuthorization(undefined, {}, usdgDomain);
    const { rpc, send } = mockRpc();
    const { deps } = buyDeps({
      rpc,
      env: allLive,
      pipeline: pipelineDeps({ venues: async () => [robinhoodVenue] }),
    });
    const r = await oneClickBuy(a.from, req({ authorization: a, chain: 'robinhood' }), deps);
    expect(r.steps.vault.status).toBe('sent');
    expect(r.steps.fund).toMatchObject({ status: 'sent', amount: '50000000' });
    expect(send.mock.calls.map((c) => c[0])).toEqual(['robinhood', 'robinhood']);
    const [, key, tx] = send.mock.calls[1]!;
    expect(key).toBe(AGENT_KEY);
    expect(tx.to).toBe(USDG);
    expect(rpc.read).toHaveBeenCalledWith(
      'robinhood',
      expect.objectContaining({ functionName: 'authorizationState' }),
    );
    // A Base-signed (USDC domain) authorization is refused for a robinhood buy.
    const base = await signAuthorization();
    await expect(
      authenticate(req({ authorization: base, chain: 'robinhood' }), deps),
    ).rejects.toMatchObject({ code: 'authorization_wrong_chain', status: 400 });
    await expect(
      authenticate(
        req({ authorization: { ...a, chainId: undefined, token: USDC }, chain: 'robinhood' }),
        deps,
      ),
    ).rejects.toMatchObject({ code: 'authorization_wrong_token', status: 400 });
  });

  it('503 agent_no_gas when the agent has ~no native gas on the chain; nothing sent', async () => {
    const a = await signAuthorization();
    const { rpc, send } = mockRpc({ gas: 0n });
    const { deps, ensSend } = buyDeps({ rpc, env: allLive });
    await expect(oneClickBuy(a.from, req({ authorization: a }), deps)).rejects.toMatchObject({
      code: 'agent_no_gas',
      status: 503,
    });
    expect(send).not.toHaveBeenCalled();
    expect(ensSend).not.toHaveBeenCalled();
  });

  it('a failing createVault never submits the authorization', async () => {
    const a = await signAuthorization();
    const { rpc, send } = mockRpc({ sendFails: '0x' });
    const { deps } = buyDeps({ rpc, env: allLive });
    const r = await oneClickBuy(a.from, req({ authorization: a }), deps);
    expect(r.steps.vault.status).toBe('error');
    expect(r.steps.fund).toMatchObject({ status: 'skipped', message: 'not reached' });
    expect(send).toHaveBeenCalledTimes(1); // the failed createVault only
  });

  it('the permit path still works (permit + transferFrom)', async () => {
    const permit = await signPermit();
    const { rpc, send } = mockRpc({ deployed: true });
    const { deps } = buyDeps({ rpc, env: { EXECUTE_LIVE: 'true' } });
    const r = await oneClickBuy(permit.owner, req({ permit }), deps);
    expect(r.steps.fund).toMatchObject({ status: 'sent', amount: '50000000' });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('POST /v1/buy accepts the authorization body; /status lists the funding methods', async () => {
    const a = await signAuthorization();
    const app = createBuyApp({
      deps: () => buyDeps({ rpc: mockRpc().rpc }).deps,
      rpc: mockRpc().rpc,
    });
    const res = await app.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json', host: 'phlux.test' },
      body: JSON.stringify({ asset: 'GOOGL', notionalUsd: 50, authorization: a }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { owner: string; steps: { fund: { status: string } } };
    expect(body.owner).toBe(a.from);
    expect(body.steps.fund.status).toBe('dry-run');
    const bad = await app.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        asset: 'GOOGL',
        notionalUsd: 50,
        authorization: { ...a, nonce: '0x01' },
      }),
    });
    expect(bad.status).toBe(400);
    const status = (await (await app.request('/status')).json()) as { funding: string[] };
    expect(status.funding).toEqual(['eip3009', 'permit']);
  });
});
