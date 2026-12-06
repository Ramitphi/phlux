import { describe, expect, it, vi } from 'vitest';
import { TEXT_KEYS, buildRecords, resolveAgent, type EnsReader } from '../../src/ens';
import { agentView } from '../../src/api/agents';

const OWNER = '0x02f9be9D8844aFe421fE622025956340963E7a22' as const;
const profile = { handle: 'alice', owner: OWNER, baseUrl: 'https://api.x' };

describe('vault-name records (WP-54)', () => {
  it('describes the vault and points phlux.manager at the parent', () => {
    const r = buildRecords(profile);
    expect(r.texts[TEXT_KEYS.description]).toBe(
      'Phlux vault alice.phluxtrade.eth, managed by phluxtrade.eth',
    );
    expect(r.texts['phlux.manager']).toBe('phluxtrade.eth');
    expect(r.texts['phlux.owner']).toBe(OWNER);
  });

  it('uses the configured parent, not a hard-coded one', () => {
    const r = buildRecords(profile, 'other.eth');
    expect(r.texts.description).toBe('Phlux vault alice.other.eth, managed by other.eth');
    expect(r.texts['phlux.manager']).toBe('other.eth');
  });

  it('resolves the bare parent name (the manager agent)', async () => {
    const texts: Record<string, string> = {
      description: 'Phlux fund-manager agent',
      'agent-context': '{}',
    };
    const client = {
      getEnsAddress: vi.fn(async ({ coinType }) =>
        coinType === 60n ? ('0xde6e8c99a59d3d1eb031f780e88e38f843939bb6' as const) : null,
      ),
      getEnsText: vi.fn(async ({ name, key }) =>
        name === 'phluxtrade.eth' ? (texts[key] ?? null) : null,
      ),
      getEnsResolver: vi.fn(),
      readContract: vi.fn(),
    } satisfies EnsReader;
    const r = await resolveAgent('phluxtrade.eth', client);
    expect(r.found).toBe(true);
    expect(r.name).toBe('phluxtrade.eth');
    expect(r.addresses.ethereum).toBe('0xde6e8c99a59d3d1eb031f780e88e38f843939bb6');
    expect(agentView(r).texts.description).toBe('Phlux fund-manager agent');
  });
});
