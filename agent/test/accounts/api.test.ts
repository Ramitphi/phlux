import { describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Address } from 'viem';
import {
  createAccountsApp,
  paymentNetwork,
  type AccountsRouteOptions,
} from '../../src/api/accounts';
import { paymentOptions } from '../../src/payments/options';
import {
  decode402,
  paymentHeader,
  paymentHeaderFor,
  stubEvmFacilitator,
  stubFacilitator,
} from '../payments/stub';
import { NOW, VAULT, accountDeps, pipelineDeps, signed } from './helpers';

const PAYER = '0.0.4242';
const ALIAS = privateKeyToAccount(generatePrivateKey()).address;

function setup(over: Partial<AccountsRouteOptions> = {}, alias: Address | null = ALIAS) {
  const stub = stubFacilitator(PAYER);
  const app = createAccountsApp({
    deps: () => accountDeps(),
    pipeline: () => pipelineDeps(),
    execute: async () => ({ status: 'dry_run' }),
    evmAlias: async () => alias,
    llm: null,
    now: () => NOW,
    payment: {
      options: paymentOptions('testnet'),
      facilitators: [stub.client],
      payTo: () => '0.0.1001',
    },
    ...over,
  });
  return { app, calls: stub.calls };
}

const post = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

/** 402 → pay → retry (stub facilitator accepts anything). */
async function paidPost(app: ReturnType<typeof setup>['app'], path: string, body: unknown) {
  const first = await app.request(path, post(body));
  expect(first.status).toBe(402);
  return app.request(path, post(body, { 'payment-signature': paymentHeader(decode402(first)) }));
}

describe('/v1/accounts', () => {
  it('POST with OwnerAuth opens without paying', async () => {
    const { app, calls } = setup();
    const auth = await signed('open');
    const res = await app.request('/', post({ chains: ['base', 'arbitrum'], auth }));
    expect(res.status).toBe(200);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = (await res.json()) as any;
    expect(body.account).toMatchObject({ owner: auth.owner, vault: VAULT });
    expect(body.vaults.map((v: { status: string }) => v.status)).toEqual(['exists', 'sign']);
    expect(body.vaults[1]).toMatchObject({ from: auth.owner, value: '0' }); // owner signs
    expect(calls.verify).toBe(0);
  });

  it('POST unpaid → 402 at ACCOUNT_OPEN_PRICE_USD; paid → owner = payer EVM alias, settled', async () => {
    const { app, calls } = setup();
    const first = await app.request('/', post({}));
    expect(decode402(first).accepts[0]).toMatchObject({ amount: '100000' }); // $0.10 in USDC units
    const res = await paidPost(app, '/', {});
    expect(res.status).toBe(200);
    expect(((await res.json()) as { account: { owner: string } }).account.owner).toBe(ALIAS);
    expect(calls).toEqual({ verify: 1, settle: 1 });
  });

  it('paid by an ED25519 payer without auth → 401, not settled', async () => {
    const { app, calls } = setup({}, null);
    const res = await paidPost(app, '/', {});
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'no_evm_alias' });
    expect(calls.settle).toBe(0);
  });

  it('EVM rail (eip155:*): the payer address is the owner, no mirror lookup', async () => {
    const evmPayer = privateKeyToAccount(generatePrivateKey()).address;
    const stub = stubFacilitator(evmPayer);
    const evmAlias = vi.fn();
    const app = createAccountsApp({
      deps: () => accountDeps(),
      evmAlias,
      now: () => NOW,
      payment: {
        options: paymentOptions('testnet'),
        facilitators: [stub.client],
        payTo: () => '0.0.1001',
      },
      payerNetwork: () => 'eip155:8453',
    });
    const res = await paidPost(app, '/', {});
    expect(res.status).toBe(200);
    expect(((await res.json()) as { account: { owner: string } }).account.owner).toBe(evmPayer);
    expect(evmAlias).not.toHaveBeenCalled();
  });

  it('EVM payer on /:owner/intents: payer must equal :owner (403 otherwise)', async () => {
    const evmPayer = privateKeyToAccount(generatePrivateKey()).address;
    const stub = stubFacilitator(evmPayer.toLowerCase());
    const app = createAccountsApp({
      deps: () => accountDeps(),
      pipeline: () => pipelineDeps(),
      execute: async () => ({ status: 'dry_run' }),
      evmAlias: vi.fn(),
      llm: null,
      now: () => NOW,
      payment: {
        options: paymentOptions('testnet'),
        facilitators: [stub.client],
        payTo: () => '0.0.1001',
      },
      payerNetwork: () => 'eip155:8453',
    });
    const body = { asset: 'GOOGL', side: 'buy', notionalUsd: 50 };
    const ok = await paidPost(app, `/${evmPayer}/intents`, body);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { owner: string }).owner).toBe(evmPayer); // checksummed
    const no = await paidPost(app, `/${ALIAS}/intents`, body);
    expect(no.status).toBe(403);
    expect(stub.calls.settle).toBe(1); // the refused request is not settled
  });

  it('real Base rail via paid(): payerNetwork eip155 → payer is the owner', async () => {
    const PAYTO_EVM = '0x2222222222222222222222222222222222222222';
    const evmPayer = privateKeyToAccount(generatePrivateKey()).address;
    const hedera = stubFacilitator('0.0.4242');
    const evm = stubEvmFacilitator(evmPayer.toLowerCase(), ['eip155:84532']);
    const app = createAccountsApp({
      deps: () => accountDeps(),
      evmAlias: async () => null, // the Hedera path would answer 401
      now: () => NOW,
      payment: {
        options: paymentOptions('testnet', { X402_PAYTO_EVM_ADDRESS: PAYTO_EVM }),
        facilitators: [hedera.client, evm.client],
        payTo: (o) => (o.payTo === 'evm' ? PAYTO_EVM : '0.0.1001'),
      },
    });
    const first = await app.request('/', post({}));
    expect(first.status).toBe(402);
    const header = paymentHeaderFor(decode402(first), 'eip155:84532');
    const res = await app.request('/', post({}, { 'payment-signature': header }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { account: { owner: string } }).account.owner).toBe(evmPayer);
    expect(evm.calls.settle).toBe(1);
  });

  it('paymentNetwork reads accepted.network from the payment header', async () => {
    const { Hono } = await import('hono');
    const h = new Hono().get('/', (c) => c.text(paymentNetwork(c) ?? 'none'));
    const header = Buffer.from(JSON.stringify({ accepted: { network: 'eip155:8453' } })).toString(
      'base64',
    );
    expect(await (await h.request('/', { headers: { 'payment-signature': header } })).text()).toBe(
      'eip155:8453',
    );
    expect(await (await h.request('/')).text()).toBe('none');
  });

  it('invalid body → 400 before any paywall', async () => {
    const { app } = setup();
    const res = await app.request('/', post({ chains: ['ethereum'] })); // quote-only now
    expect(res.status).toBe(400);
  });

  it('GET /:owner and /:owner/deposit are free', async () => {
    const { app } = setup();
    const res = await app.request(`/${ALIAS}`);
    expect(await res.json()).toMatchObject({
      owner: ALIAS,
      vault: VAULT,
      deployed: { base: true },
      agent: expect.stringMatching(/^0x[0-9a-fA-F]{40}$/), // permit spender for POST /v1/buy
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dep = (await (await app.request(`/${ALIAS}/deposit`)).json()) as any;
    expect(dep.chains.map((c: { chain: string }) => c.chain)).toEqual([
      'base',
      'robinhood',
      'arbitrum',
    ]);
    const rh = dep.chains.find((c: { chain: string }) => c.chain === 'robinhood');
    expect(rh.cash.symbol).toBe('USDG');
    const arb = dep.chains.find((c: { chain: string }) => c.chain === 'arbitrum');
    expect(arb).toMatchObject({ chainId: 42161, vault: VAULT });
    expect(arb.cash.address).toBe('0xaf88d065e77c8cC2239327C5EDb3A432268e5831');
    expect((await app.request('/nope')).status).toBe(400);
  });

  it('POST /:owner/intents: signer must be the owner (403 otherwise)', async () => {
    const execute = vi.fn(async () => ({ status: 'dry_run', minOut: '1' }));
    const { app } = setup({ execute });
    const auth = await signed('intent');
    const body = { asset: 'GOOGL', side: 'buy', notionalUsd: 50, dryRun: false, auth };
    const ok = await app.request(`/${auth.owner}/intents`, post(body));
    expect(ok.status).toBe(200);
    const r = (await ok.json()) as object;
    expect(r).toMatchObject({
      decision: 'execute',
      vault: VAULT,
      execution: { status: 'dry_run', minOut: '1' }, // executor result passed through
    });
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ vault: VAULT, chain: 'base', dryRun: false }),
    );
    const other = await signed('intent', undefined, NOW, 'zzzz99999');
    const no = await app.request(`/${ALIAS}/intents`, post({ ...body, auth: other }));
    expect(no.status).toBe(403);
  });

  it('POST /:owner/intents paid by x402: payer alias must equal :owner', async () => {
    const { app } = setup();
    const ok = await paidPost(app, `/${ALIAS}/intents`, { text: 'quote $20 of GOOGL' });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { execution: unknown }).execution).toMatchObject({
      status: 'skipped',
    });
    const no = await paidPost(app, `/${VAULT}/intents`, { text: 'quote $20 of GOOGL' });
    expect(no.status).toBe(403);
  });
});
