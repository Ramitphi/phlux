import { describe, expect, it } from 'vitest';
import {
  agentAddresses,
  buildRegisterBody,
  buildVaultDryRunBody,
  registerAgent,
  registerAuthMessage,
  registerErrorCopy,
  registerStep,
  registerTxLink,
  vaultRows,
} from '@/lib/onboard-live';
import { AgentApiError } from '@/lib/policy';

const OWNER = '0x1111111111111111111111111111111111111111' as const;
const VAULT = '0x2222222222222222222222222222222222222222' as const;
const AUTH = { owner: OWNER, message: 'm', signature: '0xab' as const };
const json =
  (status: number, body: unknown): typeof fetch =>
  async () =>
    new Response(JSON.stringify(body), { status });

describe('onboard-live helpers', () => {
  it('points vault chains at the vault and Ethereum at the owner', () => {
    expect(agentAddresses(OWNER, VAULT)).toEqual({
      ethereum: OWNER,
      base: VAULT,
      robinhood: VAULT,
      arbitrum: VAULT,
    });
    expect(agentAddresses(OWNER, null).base).toBe(OWNER);
    const dry = buildVaultDryRunBody('alice', OWNER, VAULT, '0.0.7');
    expect(dry).toMatchObject({ handle: 'alice', dryRun: true, hederaAccountId: '0.0.7' });
    expect(dry.addresses.arbitrum).toBe(VAULT);
  });

  it('lists every vault chain with status and explorer link', () => {
    const rows = vaultRows({ vault: VAULT, deployed: { base: true } });
    expect(rows.map((r) => r.chain)).toEqual(['base', 'robinhood', 'arbitrum']);
    expect(rows[0]).toMatchObject({
      deployed: true,
      href: `https://basescan.org/address/${VAULT}`,
    });
    expect(rows[2]!.deployed).toBe(false);
    expect(vaultRows(undefined).every((r) => r.href === null && !r.deployed)).toBe(true);
  });

  it('builds the register OwnerAuth message in the agent format', () => {
    const lower = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';
    expect(registerAuthMessage(lower, '2026-12-05T00:00:00.000Z', 'abcdEFGH12345678')).toBe(
      'Phlux account\naction: register\nowner: 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045\n' +
        'timestamp: 2026-12-05T00:00:00.000Z\nnonce: abcdEFGH12345678',
    );
    expect(registerAuthMessage(OWNER, 't')).toMatch(/\nnonce: [A-Za-z0-9]{16}$/);
  });

  it('builds the live register body', () => {
    expect(buildRegisterBody({ handle: 'alice', owner: OWNER, vault: VAULT, auth: AUTH })).toEqual({
      handle: 'alice',
      owner: OWNER,
      dryRun: false,
      addresses: { ethereum: OWNER, base: VAULT, robinhood: VAULT, arbitrum: VAULT },
      auth: AUTH,
    });
  });

  it('maps every error to plain words', () => {
    expect(registerErrorCopy(403, 'live_off')).toMatch(/switched off/);
    expect(registerErrorCopy(409, 'name_taken')).toMatch(/already registered/);
    expect(registerErrorCopy(429, 'rate_limited')).toMatch(/Wait a minute/);
    expect(registerErrorCopy(401, 'bad_signature')).toMatch(/signature/);
    expect(registerErrorCopy(401, 'expired')).toMatch(/expired/);
    expect(registerErrorCopy(0, 'unreachable')).toMatch(/Cannot reach/);
    expect(registerErrorCopy(500, 'boom', 'kaput')).toBe('kaput');
  });

  it('posts the register body and returns the sent result', async () => {
    let sent: unknown;
    const ok = {
      status: 'sent',
      txHash: '0xfeed',
      txUrl: '',
      name: 'alice.phluxtrade.eth',
      ensUrl: '',
    };
    const fetchImpl: typeof fetch = async (_u, init) => {
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify(ok), { status: 200 });
    };
    const body = buildRegisterBody({ handle: 'alice', owner: OWNER, vault: null, auth: AUTH });
    const r = await registerAgent('http://x', body, fetchImpl);
    expect(sent).toEqual(body);
    expect(registerTxLink(r)).toBe('https://etherscan.io/tx/0xfeed');
    expect(registerTxLink({ txHash: '0x1', txUrl: 'https://e/tx/0x1' })).toBe('https://e/tx/0x1');
  });

  it('throws plain-words errors for API failures and unreachable agent', async () => {
    const err = (f: typeof fetch) =>
      registerAgent('http://x', {} as never, f).catch((e: AgentApiError) => e);
    const taken = await err(json(409, { error: 'name_taken' }));
    expect(taken).toBeInstanceOf(AgentApiError);
    expect((taken as AgentApiError).message).toMatch(/already registered/);
    expect(((await err(json(403, { error: 'live_off' }))) as Error).message).toMatch(/off/);
    expect(((await err(json(200, { status: 'dry_run' }))) as Error).message).toMatch(/Unexpected/);
    const down = await err(async () => {
      throw new TypeError('fetch failed');
    });
    expect((down as AgentApiError).message).toMatch(/Cannot reach/);
  });

  it('derives the register step', () => {
    const base = {
      liveOn: true,
      previewed: true,
      phase: 'idle' as const,
      result: null,
      error: null,
    };
    expect(registerStep(base)).toBe('ready');
    expect(registerStep({ ...base, liveOn: false })).toBe('hidden');
    expect(registerStep({ ...base, previewed: false })).toBe('hidden');
    expect(registerStep({ ...base, phase: 'signing' })).toBe('signing');
    expect(registerStep({ ...base, error: 'x' })).toBe('error');
    expect(registerStep({ ...base, liveOn: false, result: {} as never })).toBe('done');
  });
});
