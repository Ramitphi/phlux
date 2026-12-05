import { describe, expect, it, vi } from 'vitest';
import { decodeFunctionData, parseAbi } from 'viem';
import { factoryFor, getChain } from '@phlux/config';

const VAULT_FACTORY = factoryFor('base')!;
import {
  PAY_CHAINS,
  defaultPayChain,
  notExecutedReasons,
  usedRoute,
  buyErrorMessage,
  cashUnits,
  createBuyClient,
  createVaultTx,
  depositTx,
  ownerAuthMessage,
  pickOpenTx,
  randomNonce,
  resultCopy,
  stepState,
  type Account,
} from '@/lib/buy';

const OWNER = '0x8ba1f109551bd432803012645ac136ddd64dba72';
const CHECKSUM = '0x8ba1f109551bD432803012645Ac136ddd64DBA72';
const VAULT = '0x1111111111111111111111111111111111111111';

describe('ownerAuthMessage', () => {
  it('matches the agent format exactly, with a checksummed owner', () => {
    expect(
      ownerAuthMessage({ action: 'intent', owner: OWNER, timestamp: '2026-12-05T10:00:00.000Z', nonce: 'abcDEF1234567890' }),
    ).toBe(
      `Phlux account\naction: intent\nowner: ${CHECKSUM}\ntimestamp: 2026-12-05T10:00:00.000Z\nnonce: abcDEF1234567890`,
    );
  });
  it('passes the agent regex', () => {
    const re = /^Phlux account\naction: (open|intent)\nowner: (0x[0-9a-fA-F]{40})\ntimestamp: (\S+)\nnonce: ([A-Za-z0-9]{8,64})$/;
    const m = ownerAuthMessage({ action: 'open', owner: OWNER, timestamp: new Date().toISOString(), nonce: randomNonce() });
    expect(re.test(m)).toBe(true);
  });
});

describe('randomNonce', () => {
  it('is 16 alphanumeric chars', () => {
    expect(randomNonce()).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(randomNonce(4, new Uint8Array([0, 26, 52, 61]))).toBe('Aa09');
  });
});

describe('stepState', () => {
  const acct = (deployed: boolean, vault: string | null = VAULT): Account => ({
    owner: CHECKSUM,
    vault: vault as Account['vault'],
    deployed: { base: deployed, robinhood: false, arbitrum: false },
  });
  const need = cashUnits(50, 6);
  it('waits for the account', () => {
    expect(stepState({ chain: 'base', account: undefined, balance: null, need })).toEqual({ vault: 'pending', cash: 'pending', buy: 'pending' });
  });
  it('asks for a vault when not deployed on the winning chain', () => {
    expect(stepState({ chain: 'base', account: acct(false), balance: null, need }).vault).toBe('active');
    expect(stepState({ chain: 'robinhood', account: acct(true), balance: 10n ** 9n, need }).vault).toBe('active');
  });
  it('asks for cash when the vault holds less than the notional', () => {
    expect(stepState({ chain: 'base', account: acct(true), balance: need - 1n, need })).toEqual({ vault: 'done', cash: 'active', buy: 'pending' });
  });
  it('enables buy when funded, done after a result', () => {
    expect(stepState({ chain: 'base', account: acct(true), balance: need, need }).buy).toBe('active');
    expect(stepState({ chain: 'base', account: acct(true), balance: need, need, bought: true }).buy).toBe('done');
  });
  it('cash unknown while the balance loads', () => {
    expect(stepState({ chain: 'base', account: acct(true), balance: undefined, need }).cash).toBe('pending');
  });
});

describe('transactions', () => {
  it('cashUnits converts USD to base units', () => {
    expect(cashUnits(50, 6)).toBe(50_000_000n);
    expect(cashUnits(0.1, 6)).toBe(100_000n);
  });
  it('pickOpenTx reads txs or vaults for the chain', () => {
    const tx = { chain: 'base', chainId: 8453, to: VAULT_FACTORY, data: '0xabcd', value: '0' };
    expect(pickOpenTx({ txs: [tx] }, 'base')).toEqual(tx);
    expect(pickOpenTx({ vaults: [{ chain: 'base', status: 'dry-run', to: VAULT_FACTORY, data: '0xab' }] }, 'base')?.chainId).toBe(8453);
    expect(pickOpenTx({ vaults: [{ chain: 'base', status: 'exists' }] }, 'base')).toBeNull();
    expect(pickOpenTx({ txs: [tx] }, 'robinhood')).toBeNull();
    expect(pickOpenTx({ vaults: [{ ...tx, status: 'exists' }] }, 'base')).toBeNull();
    expect(pickOpenTx({ vaults: [{ ...tx, status: 'sign', from: VAULT }] }, 'base')?.to).toBe(VAULT_FACTORY);
    expect(pickOpenTx(null, 'base')).toBeNull();
  });
  it('createVaultTx encodes createVault(owner, agent) on the factory', () => {
    const tx = createVaultTx('robinhood', CHECKSUM, VAULT);
    expect(tx).toMatchObject({ chainId: 4663, to: VAULT_FACTORY });
    const d = decodeFunctionData({ abi: parseAbi(['function createVault(address,address)']), data: tx.data });
    expect(d.args).toEqual([CHECKSUM, VAULT]);
  });
  it('depositTx transfers the chain cash token to the vault', () => {
    const tx = depositTx('robinhood', VAULT, 5n);
    expect(tx.to).toBe(getChain('robinhood').cash!.address);
    const d = decodeFunctionData({ abi: parseAbi(['function transfer(address,uint256)']), data: tx.data });
    expect(d.args).toEqual([VAULT, 5n]);
  });
});

describe('resultCopy', () => {
  it('dry_run', () => {
    const c = resultCopy({ status: 'dry_run', minOut: '123', simulation: { ok: true } });
    expect(c.title).toBe('Simulated OK, live trading is off');
    expect(c.lines.join(' ')).toContain('123');
    expect(c.lines.join(' ')).toContain('passed');
  });
  it('sent links to the explorer', () => {
    expect(resultCopy({ status: 'sent', txHash: '0xabc' }, 'base').link?.href).toBe('https://basescan.org/tx/0xabc');
    expect(resultCopy({ status: 'sent', txHash: '0xabc', txUrl: 'https://x/tx' }).link?.href).toBe('https://x/tx');
  });
  it('needs_rebalance names the source chain', () => {
    expect(resultCopy({ status: 'needs_rebalance', shortfallUsd: 12.5, plan: { from: 'robinhood' } }).title).toBe('Move $12.50 cash from robinhood first');
  });
  it('blocked lists violations', () => {
    const c = resultCopy({ status: 'blocked', violations: ['OVER_TRADE_CAP'], reasons: ['over cap'] });
    expect(c.tone).toBe('bad');
    expect(c.lines).toEqual(['OVER_TRADE_CAP', 'over cap']);
  });
  it('simulation_failed shows the decoded reason', () => {
    expect(resultCopy({ status: 'simulation_failed', simulation: { ok: false, revertReason: 'OverTradeCap()' } }).lines).toEqual(['OverTradeCap()']);
  });
  it('skipped, not-configured and unknown', () => {
    expect(resultCopy({ status: 'skipped', reason: 'decision: wait' }).lines).toEqual(['decision: wait']);
    expect(resultCopy({ status: 'not-configured' }).tone).toBe('warn');
    expect(resultCopy(undefined).title).toBe('Unexpected response from the agent');
  });
});

describe('client', () => {
  it('errors clearly without a base URL or when unreachable', async () => {
    await expect(createBuyClient('').account(CHECKSUM)).rejects.toThrow('not configured');
    const down = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    await expect(createBuyClient('https://a', down).account(CHECKSUM)).rejects.toThrow('unreachable');
  });
  it('posts intents with side buy and maps errors', async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'expired' }), { status: 401 }));
    const c = createBuyClient('https://a/', f);
    const auth = { owner: CHECKSUM, message: 'm', signature: '0x00' } as const;
    await expect(c.intent(CHECKSUM, { asset: 'GOOGL', notionalUsd: 50, auth })).rejects.toThrow('expired');
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(`https://a/v1/accounts/${CHECKSUM}/intents`);
    expect(JSON.parse(init.body)).toEqual({ asset: 'GOOGL', notionalUsd: 50, auth, side: 'buy' });
  });
  it('buyErrorMessage fallbacks', () => {
    expect(buyErrorMessage(402, {})).toContain('x402');
    expect(buyErrorMessage(500, {})).toBe('Agent API error (500).');
  });
});

describe('pay chain', () => {
  it('pays from base or robinhood only', () => {
    expect(PAY_CHAINS).toEqual(['base', 'robinhood']);
  });
  it('defaults to where the vault holds the most cash, else Base', () => {
    expect(defaultPayChain({ base: 0n, robinhood: 5n }, 'base')).toBe('robinhood');
    expect(defaultPayChain({ base: 9n, robinhood: 5n }, 'robinhood')).toBe('base');
    expect(defaultPayChain({}, 'robinhood')).toBe('base');
    expect(defaultPayChain({ arbitrum: 100n }, 'robinhood')).toBe('base');
  });
  it('usedRoute prefers the execution chain, else rank 1', () => {
    const pipeline = { ranked: [{ chain: 'base', venue: 'uniswap' }] };
    expect(usedRoute({ pipeline })).toEqual({ chain: 'base', venue: 'uniswap' });
    expect(usedRoute({ execution: { chain: 'robinhood' }, pipeline })).toEqual({ chain: 'robinhood', venue: undefined });
    expect(usedRoute({})).toBeNull();
  });
  it('notExecutedReasons shows up to 4 reasons unless executed', () => {
    const pipeline = { reasons: ['MARKET_CLOSED', 'b', 'c', 'd', 'e'] };
    expect(notExecutedReasons({ decision: 'wait', pipeline })).toEqual(['MARKET_CLOSED', 'b', 'c', 'd']);
    expect(notExecutedReasons({ decision: 'execute', pipeline })).toEqual([]);
  });
});
