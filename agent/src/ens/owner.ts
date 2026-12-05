// Owner → ENS name lookup (WP-47) that survives serverless restarts: rebuilt from the parent
// resolver's event logs on Ethereum mainnet, then confirmed with a live ENS read.
//
// Events read from the ENSv2 Permissioned Resolver 0x2a4dF288…b6a4 (impl 0x565b0F45…57C5); layouts
// checked against mainnet logs of tx 0x05d6c49475… (p02f9be9d.phluxtrade.eth), 2026-12-05:
//   TextUpdated(uint256 indexed resource, string indexed key, string key, string value)  0x14cf4389…
//   <name binding>(uint256 indexed resource, bytes32 indexed node, bytes dnsName)         0x66fd1d4e…
// Text events carry the resource id, not the name; the binding event maps that id to the DNS-encoded
// name (its node equals namehash(name)). The binding event's name is not in our ABI guesses, so it is
// matched by topic hash and decoded by layout.
import {
  createPublicClient,
  decodeAbiParameters,
  hexToBigInt,
  hexToBytes,
  http,
  keccak256,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { mainnet } from 'viem/chains';
import { normalize } from 'viem/ens';
import { rpcUrlsFor } from '@phlux/config';
import { TEXT_KEYS } from './records';

type Env = Record<string, string | undefined>;

export const TEXT_UPDATED_TOPIC = keccak256(toHex('TextUpdated(uint256,string,string,string)'));
export const NAME_BOUND_TOPIC =
  '0x66fd1d4edf16fc35ee08adaecfdf6fd5f75283da903b50f642558d6e0ba630ff' as const;
export const OWNER_KEY_TOPIC = keccak256(toHex(TEXT_KEYS.owner));

/**
 * Block where the registrar key got setter roles on the resolver (EACRolesChanged, tx
 * 0x3e4963a29a044077f8eb9ca641bfc432ea1d029e33a37bc8168e9eec1382ccf2): no agent record predates it.
 */
export const FIRST_AGENT_BLOCK = 26_566_227n;
/** Default lookback when ENS_LOGS_FROM_BLOCK is unset (~7 days of mainnet blocks). */
export const DEFAULT_LOOKBACK = 50_000n;
/** eth_getLogs window; ethereum-rpc.publicnode.com accepts 5k-block ranges. */
export const LOG_CHUNK = 5_000n;
export const OWNER_CACHE_MS = 10 * 60_000;
/** A miss is cached briefly so a fresh registration elsewhere is seen soon. */
export const MISS_CACHE_MS = 60_000;

export interface RawLog {
  topics: Hex[];
  data: Hex;
  blockNumber?: Hex | bigint | null;
}
/** The two RPC calls the scan needs; tests pass a mock. */
export interface LogReader {
  getBlockNumber(): Promise<bigint>;
  getLogs(f: {
    address: Address;
    topics: (Hex | Hex[] | null)[];
    fromBlock: bigint;
    toBlock: bigint;
  }): Promise<RawLog[]>;
}

export function mainnetLogReader(env: Env = process.env): LogReader {
  const [url] = rpcUrlsFor('ethereum', env);
  const c = createPublicClient({ chain: mainnet, transport: http(url) });
  return {
    getBlockNumber: () => c.getBlockNumber(),
    getLogs: (f) =>
      c.request({
        method: 'eth_getLogs',
        params: [
          {
            address: f.address,
            topics: f.topics,
            fromBlock: toHex(f.fromBlock),
            toBlock: toHex(f.toBlock),
          },
        ],
      } as never) as Promise<RawLog[]>,
  };
}

/** Decode a TextUpdated log: resource id + key + value. */
export function decodeTextUpdated(log: RawLog): { resource: bigint; key: string; value: string } {
  const [key, value] = decodeAbiParameters([{ type: 'string' }, { type: 'string' }], log.data);
  return { resource: hexToBigInt(log.topics[1]!), key, value };
}

/** DNS wire format (length-prefixed labels, 0-terminated) → dotted name. */
export function dnsDecode(b: Uint8Array): string {
  const labels: string[] = [];
  for (let i = 0; i < b.length && b[i] !== 0;) {
    const n = b[i]!;
    labels.push(new TextDecoder().decode(b.subarray(i + 1, i + 1 + n)));
    i += n + 1;
  }
  return labels.join('.');
}

/** Decode the name-binding log: resource id + normalized ENS name. */
export function decodeNameBound(log: RawLog): { resource: bigint; name: string } {
  const [dns] = decodeAbiParameters([{ type: 'bytes' }], log.data);
  return { resource: hexToBigInt(log.topics[1]!), name: normalize(dnsDecode(hexToBytes(dns))) };
}

export interface FindNameDeps {
  logs: LogReader;
  resolver: Address;
  /** Live check: the name's phlux.owner text right now. */
  ownerOf: (name: string) => Promise<string | null>;
  env?: Env;
}

/**
 * Scan resolver logs newest → oldest for `phlux.owner = owner`, map the resource id to its name,
 * and return the first name whose live phlux.owner still equals `owner`. A chunk the RPC refuses
 * (e.g. older than a non-archive node keeps) is skipped. null when nothing matches.
 */
export async function scanNameByOwner(owner: Address, deps: FindNameDeps): Promise<string | null> {
  const env = deps.env ?? process.env;
  const latest = await deps.logs.getBlockNumber();
  const raw = env.ENS_LOGS_FROM_BLOCK?.trim();
  const floor = latest > DEFAULT_LOOKBACK ? latest - DEFAULT_LOOKBACK : 0n;
  const from =
    raw && /^\d+$/.test(raw) ? BigInt(raw) : floor > FIRST_AGENT_BLOCK ? floor : FIRST_AGENT_BLOCK;
  const want = owner.toLowerCase();
  const names = new Map<bigint, string>();
  const candidates = new Set<bigint>();
  const checked = new Set<bigint>();
  for (let to = latest; to >= from; to -= LOG_CHUNK) {
    const start = to - LOG_CHUNK + 1n > from ? to - LOG_CHUNK + 1n : from;
    let logs: RawLog[];
    try {
      logs = await deps.logs.getLogs({
        address: deps.resolver,
        topics: [[TEXT_UPDATED_TOPIC, NAME_BOUND_TOPIC]],
        fromBlock: start,
        toBlock: to,
      });
    } catch {
      continue;
    }
    for (const log of logs) {
      try {
        if (log.topics[0] === NAME_BOUND_TOPIC) {
          const b = decodeNameBound(log);
          names.set(b.resource, b.name);
        } else if (log.topics[0] === TEXT_UPDATED_TOPIC && log.topics[2] === OWNER_KEY_TOPIC) {
          const t = decodeTextUpdated(log);
          if (t.value.toLowerCase() === want) candidates.add(t.resource);
        }
      } catch {
        /* malformed log: ignore */
      }
    }
    for (const r of candidates) {
      const name = names.get(r);
      if (!name || checked.has(r)) continue;
      checked.add(r);
      const live = await deps.ownerOf(name).catch(() => null);
      if (live?.toLowerCase() === want) return name;
    }
    if (start === from) break;
  }
  return null;
}

/** In-memory cache: owner (lowercase) → name (10 min) or miss (1 min). Per instance. */
export class OwnerNameCache {
  private m = new Map<string, { name: string | null; at: number }>();
  get(owner: string, now = Date.now()): string | null | undefined {
    const e = this.m.get(owner.toLowerCase());
    if (!e) return undefined;
    const ttl = e.name ? OWNER_CACHE_MS : MISS_CACHE_MS;
    return now - e.at < ttl ? e.name : undefined;
  }
  set(owner: string, name: string | null, now = Date.now()): void {
    this.m.set(owner.toLowerCase(), { name, at: now });
  }
  clear(): void {
    this.m.clear();
  }
}
export const ownerNames = new OwnerNameCache();
