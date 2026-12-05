import { describe, expect, it } from 'vitest';
import { createBuyClient, ensResultCopy, isAgentHandle, pickEns } from '@/lib/buy';
import { agentAddresses, buildVaultDryRunBody, vaultRows } from '@/lib/onboard-live';

const OWNER = '0x1111111111111111111111111111111111111111' as const;
const VAULT = '0x2222222222222222222222222222222222222222' as const;
const AUTH = { owner: OWNER, message: 'm', signature: '0xab' as const };

describe('onboard vault helpers', () => {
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
});

describe('agent name on vault creation', () => {
  it('validates handles like the agent', () => {
    expect(isAgentHandle('alice-1')).toBe(true);
    expect(isAgentHandle('ab')).toBe(false);
    expect(isAgentHandle('Alice')).toBe(false);
    expect(isAgentHandle('a'.repeat(33))).toBe(false);
  });

  it('sends handle in POST /v1/accounts only when given', async () => {
    const bodies: unknown[] = [];
    const api = createBuyClient('http://x', async (_u, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response('{}', { status: 200 });
    });
    await api.open(AUTH, ['base'], 'alice');
    await api.open(AUTH, ['base']);
    expect(bodies).toEqual([
      { auth: AUTH, chains: ['base'], handle: 'alice' },
      { auth: AUTH, chains: ['base'] },
    ]);
  });

  it('picks the ens result from the response', () => {
    expect(pickEns({ ens: { status: 'sent', name: 'a.phluxtrade.eth' } })?.status).toBe('sent');
    expect(pickEns({ vaults: [] })).toBeNull();
    expect(pickEns(null)).toBeNull();
  });

  it('turns every ens status into plain words and links', () => {
    const name = 'alice.phluxtrade.eth';
    const sent = ensResultCopy({ status: 'sent', name, txHash: '0xfeed' });
    expect(sent.tone).toBe('ok');
    expect(sent.links.map((l) => l.href)).toEqual([
      'https://etherscan.io/tx/0xfeed',
      'https://app.ens.domains/alice.phluxtrade.eth',
    ]);
    const urls = ensResultCopy({ status: 'sent', name, txUrl: 'https://e/1', ensUrl: 'https://n' });
    expect(urls.links.map((l) => l.href)).toEqual(['https://e/1', 'https://n']);
    expect(ensResultCopy({ status: 'dry-run', name }).line).toMatch(/switched off/);
    expect(ensResultCopy({ status: 'taken', name }).title).toMatch(/already taken/);
    expect(ensResultCopy({ status: 'limited', name }).line).toMatch(/Too many/);
    expect(ensResultCopy({ status: 'error', name, message: 'boom' })).toMatchObject({
      tone: 'bad',
      line: 'boom',
    });
  });
});
