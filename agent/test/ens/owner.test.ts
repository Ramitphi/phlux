import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeAbiParameters, toHex, type Address } from 'viem';
import { packetToBytes } from 'viem/ens';
import {
  NAME_BOUND_TOPIC,
  OwnerNameCache,
  buildRecords,
  decodeNameBound,
  decodeTextUpdated,
  findNameByOwner,
  ownerNames,
  publicWebUrl,
  rememberName,
  scanNameByOwner,
  type LogReader,
  type RawLog,
} from '../../src/ens';

// Real mainnet logs from the resolver (tx 0x05d6c49475…, block 0x1955f2c): p02f9be9d.phluxtrade.eth.
const OWNER = '0x02f9be9D8844aFe421fE622025956340963E7a22' as Address;
const NAME_LOG: RawLog = {
  topics: [
    NAME_BOUND_TOPIC,
    '0x0000000000000000000000000000000000000000000000000000000000000003',
    '0x6cfeaa31920cc023bd3727ec77d42fea14d4f7437622958ff47934ee3111f018',
  ],
  data: '0x0000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000001a097030326639626539640a70686c757874726164650365746800000000000000',
};
const OWNER_LOG: RawLog = {
  topics: [
    '0x14cf4389d9a790cb32a054e033d7e3d3b78119dee4fea3c0983aac1db3f54015',
    '0x0000000000000000000000000000000000000000000000000000000000000003',
    '0x9f90cd48804e39bed6cd04682b2ee9b04ed4a1f69c117ae30972b57f6331e331',
  ],
  data: '0x00000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000080000000000000000000000000000000000000000000000000000000000000000b70686c75782e6f776e6572000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000002a30783032663962653944383834346146653432316645363232303235393536333430393633453761323200000000000000000000000000000000000000000000',
};
const RESOLVER = '0x2a4dF28898223bA336137248892F54622D08b6a4' as Address;
const LATEST = 26_700_000n;

/** Logs keyed by the block they sit in; getLogs returns those inside [from, to]. */
function reader(at: Array<[bigint, RawLog]>, fail: (from: bigint) => boolean = () => false) {
  const getLogs = vi.fn(async (f: { fromBlock: bigint; toBlock: bigint }) => {
    if (fail(f.fromBlock)) throw new Error('Archive requests require a personal token');
    return at.filter(([b]) => b >= f.fromBlock && b <= f.toBlock).map(([, l]) => l);
  });
  return { getBlockNumber: async () => LATEST, getLogs } as LogReader & { getLogs: typeof getLogs };
}
const deps = (logs: LogReader, live: string | null = OWNER, env = {}) => ({
  logs,
  resolver: RESOLVER,
  env,
  ownerOf: vi.fn(async () => live),
});

afterEach(() => ownerNames.clear());

describe('resolver log decoding', () => {
  it('decodes TextUpdated and the name binding from real logs', () => {
    expect(decodeTextUpdated(OWNER_LOG)).toEqual({
      resource: 3n,
      key: 'phlux.owner',
      value: OWNER,
    });
    expect(decodeNameBound(NAME_LOG)).toEqual({ resource: 3n, name: 'p02f9be9d.phluxtrade.eth' });
  });
});

describe('scanNameByOwner', () => {
  it('finds the name (case-insensitive owner) and confirms it live', async () => {
    const logs = reader([
      [LATEST - 12_000n, NAME_LOG],
      [LATEST - 12_000n, OWNER_LOG],
    ]);
    const d = deps(logs);
    expect(await scanNameByOwner(OWNER.toLowerCase() as Address, d)).toBe(
      'p02f9be9d.phluxtrade.eth',
    );
    expect(d.ownerOf).toHaveBeenCalledWith('p02f9be9d.phluxtrade.eth');
    // Scans newest → oldest in 5k chunks and stops once found (3 chunks to reach -12k).
    expect(logs.getLogs).toHaveBeenCalledTimes(3);
    expect(logs.getLogs.mock.calls[0]![0]).toMatchObject({
      toBlock: LATEST,
      fromBlock: LATEST - 4_999n,
    });
  });

  it('pairs a name binding found in an older chunk with a newer owner record', async () => {
    const logs = reader([
      [LATEST - 20_000n, NAME_LOG],
      [LATEST - 100n, OWNER_LOG],
    ]);
    expect(await scanNameByOwner(OWNER, deps(logs))).toBe('p02f9be9d.phluxtrade.eth');
  });

  it('null when phlux.owner changed since (live check fails) or for another owner', async () => {
    const at: Array<[bigint, RawLog]> = [
      [LATEST - 1n, NAME_LOG],
      [LATEST - 1n, OWNER_LOG],
    ];
    expect(
      await scanNameByOwner(OWNER, deps(reader(at), '0x0000000000000000000000000000000000000001')),
    ).toBeNull();
    const other = '0x00000000000000000000000000000000000000aa' as Address;
    expect(await scanNameByOwner(other, deps(reader(at)))).toBeNull();
  });

  it('skips chunks the RPC refuses and honours ENS_LOGS_FROM_BLOCK', async () => {
    const at: Array<[bigint, RawLog]> = [
      [LATEST - 30_000n, NAME_LOG],
      [LATEST - 30_000n, OWNER_LOG],
    ];
    const flaky = reader(at, (from) => from > LATEST - 10_000n);
    expect(await scanNameByOwner(OWNER, deps(flaky))).toBe('p02f9be9d.phluxtrade.eth');
    const late = reader(at);
    const env = { ENS_LOGS_FROM_BLOCK: String(LATEST - 9_999n) };
    expect(await scanNameByOwner(OWNER, deps(late, OWNER, env))).toBeNull();
    expect(late.getLogs).toHaveBeenCalledTimes(2);
    expect(late.getLogs.mock.calls[1]![0].fromBlock).toBe(LATEST - 9_999n);
  });

  it('defaults to the latest 50k blocks, never before the first agent block', async () => {
    const logs = reader([]);
    await scanNameByOwner(OWNER, deps(logs));
    const froms = logs.getLogs.mock.calls.map((c) => c[0].fromBlock);
    expect(froms.at(-1)).toBe(LATEST - 50_000n > 26_566_227n ? LATEST - 50_000n : 26_566_227n);
  });
});

describe('findNameByOwner', () => {
  const OTHER = '0x0000000000000000000000000000000000000001';
  const REV = `phlux.agent.${OWNER.toLowerCase()}`;
  /** ENS text mock keyed by `name|key`. */
  const client = (texts: Record<string, string>) => ({
    getEnsAddress: vi.fn(),
    getEnsText: vi.fn(
      async (a: { name: string; key: string }) => texts[`${a.name}|${a.key}`] ?? null,
    ),
    getEnsResolver: vi.fn(async () => RESOLVER),
    readContract: vi.fn(),
  });

  it('(a) reverse record on the parent, confirmed by phlux.owner; then cached', async () => {
    const c = client({
      [`phluxtrade.eth|${REV}`]: 'alice',
      'alice.phluxtrade.eth|phlux.owner': OWNER.toLowerCase(),
    });
    const logs = reader([]);
    expect(await findNameByOwner(OWNER, { env: {}, client: c, logs })).toBe('alice.phluxtrade.eth');
    expect(await findNameByOwner(OWNER, { env: {}, client: c, logs })).toBe('alice.phluxtrade.eth');
    expect(logs.getLogs).not.toHaveBeenCalled();
    expect(c.getEnsText).toHaveBeenCalledTimes(2);
  });

  it('(b) default p<8hex> handle when there is no (valid) reverse record', async () => {
    const c = client({
      [`phluxtrade.eth|${REV}`]: 'stolen', // points at a name owned by someone else
      'stolen.phluxtrade.eth|phlux.owner': OTHER,
      'p02f9be9d.phluxtrade.eth|phlux.owner': OWNER,
    });
    const logs = reader([]);
    expect(await findNameByOwner(OWNER, { env: {}, client: c, logs })).toBe(
      'p02f9be9d.phluxtrade.eth',
    );
    expect(logs.getLogs).not.toHaveBeenCalled();
  });

  it('(c) falls back to the log scan, still confirmed live', async () => {
    // Same resource id as OWNER_LOG, bound to alice.phluxtrade.eth (not the default handle).
    const aliceLog: RawLog = {
      topics: [NAME_LOG.topics[0]!, NAME_LOG.topics[1]!, NAME_LOG.topics[2]!],
      data: encodeAbiParameters(
        [{ type: 'bytes' }],
        [toHex(packetToBytes('alice.phluxtrade.eth'))],
      ),
    };
    const at: Array<[bigint, RawLog]> = [
      [LATEST, aliceLog],
      [LATEST, OWNER_LOG],
    ];
    const logs = reader(at);
    const ok = client({ 'alice.phluxtrade.eth|phlux.owner': OWNER });
    expect(await findNameByOwner(OWNER, { env: {}, client: ok, logs })).toBe(
      'alice.phluxtrade.eth',
    );
    expect(logs.getLogs).toHaveBeenCalled();
    ownerNames.clear();
    const moved = client({ 'alice.phluxtrade.eth|phlux.owner': OTHER });
    expect(await findNameByOwner(OWNER, { env: {}, client: moved, logs: reader(at) })).toBeNull();
  });

  it('stays offline with an injected client and no log reader; rememberName fills the cache', async () => {
    const c = client({});
    expect(await findNameByOwner(OWNER, { env: {}, client: c })).toBeNull();
    expect(c.getEnsResolver).not.toHaveBeenCalled();
    rememberName(OWNER, 'alice.phluxtrade.eth');
    expect(await findNameByOwner(OWNER, { env: {}, client: c })).toBe('alice.phluxtrade.eth');
  });

  it('cache: hits last 10 min, misses 1 min', () => {
    const cache = new OwnerNameCache();
    cache.set(OWNER, 'a.phluxtrade.eth', 0);
    cache.set('0xB', null, 0);
    expect(cache.get(OWNER.toLowerCase(), 9 * 60_000)).toBe('a.phluxtrade.eth');
    expect(cache.get(OWNER, 11 * 60_000)).toBeUndefined();
    expect(cache.get('0xb', 30_000)).toBeNull();
    expect(cache.get('0xb', 61_000)).toBeUndefined();
  });
});

describe('url record', () => {
  it('points to the web profile page; PUBLIC_WEB_URL / webUrl override', () => {
    const r = buildRecords({ handle: 'Alice', owner: OWNER, baseUrl: 'https://api.x' });
    expect(r.texts.url).toBe(`${publicWebUrl({})}/alice`);
    expect(publicWebUrl({})).toBe('https://phlux-kappa.vercel.app');
    expect(publicWebUrl({ PUBLIC_WEB_URL: 'https://web.x/' })).toBe('https://web.x');
    const w = buildRecords({
      handle: 'bob',
      owner: OWNER,
      baseUrl: 'https://api.x',
      webUrl: 'https://w.x/',
    });
    expect(w.texts.url).toBe('https://w.x/bob');
    expect(w.texts['agent-endpoint[a2a]']).toBe('https://api.x/.well-known/agent.json');
  });
});
