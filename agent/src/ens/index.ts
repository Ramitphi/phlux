// ENS agent names (WP-20): <handle>.phluxtrade.eth, resolved and written on Ethereum mainnet.
// ENSv2 model: subnames are record bundles on the parent's Permissioned Resolver, served by
// wildcard resolution through the Universal Resolver (no per-subname token, no extra contracts).
// https://docs.ens.domains/ensv2/subnames · https://docs.ens.domains/ensv2/permissioned-resolver
// One-time builder setup: ./SETUP.md
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  http,
  parseAbi,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { mainnet } from 'viem/chains';
import { packetToBytes } from 'viem/ens';
import { rpcUrlsFor } from '@phlux/config';
import {
  DEFAULT_ENS_PARENT,
  EVM_CHAINS,
  TEXT_KEYS,
  agentName,
  coinTypeFor,
  defaultHandle,
  reverseKey,
  toEnsName,
  type AgentRecords,
  type EvmChainKey,
} from './records';
import { isLive } from '../live';
import { mainnetLogReader, ownerNames, scanNameByOwner, type LogReader } from './owner';

export * from './records';
export * from './owner';

type Env = Record<string, string | undefined>;

/** The viem calls this module makes; tests pass a mock. */
export interface EnsReader {
  getEnsAddress(a: { name: string; coinType?: bigint }): Promise<Address | null>;
  getEnsText(a: { name: string; key: string }): Promise<string | null>;
  getEnsResolver(a: { name: string }): Promise<Address>;
  readContract(a: {
    address: Address;
    abi: typeof RESOLVER_ABI;
    functionName: 'hasRootRoles';
    args: readonly [bigint, Address];
  }): Promise<boolean>;
}
export interface EnsWriter {
  account: { address: Address };
  sendTransaction(a: { to: Address; data: Hex }): Promise<Hex>;
}

/** ENSv2 PermissionedResolver: setters take the DNS-encoded name, not a namehash. */
export const RESOLVER_ABI = parseAbi([
  'function setText(bytes name, string key, string value)',
  'function setAddress(bytes name, uint256 coinType, bytes addressBytes)',
  'function multicall(bytes[] data) returns (bytes[] results)',
  'function hasRootRoles(uint256 roleBitmap, address account) view returns (bool)',
]);
export const ROLE_SET_ADDRESS = 1n << 0n;
export const ROLE_SET_TEXT = 1n << 4n;

export class EnsError extends Error {
  constructor(
    readonly code: 'name_taken' | 'live_disabled' | 'no_signer' | 'signer_not_authorized',
    message: string,
  ) {
    super(message);
  }
}

export const ensParent = (env: Env = process.env) => env.ENS_PARENT?.trim() || DEFAULT_ENS_PARENT;

export function mainnetClient(env: Env = process.env): EnsReader {
  const [url] = rpcUrlsFor('ethereum', env);
  return createPublicClient({ chain: mainnet, transport: http(url, { batch: true }) }) as EnsReader;
}

export interface ResolvedAgent extends AgentRecords {
  name: string;
  found: boolean;
}

/** Look up an agent's addresses and text records from ENS (any ENS-aware client sees the same). */
export async function resolveAgent(
  input: string,
  client: EnsReader = mainnetClient(),
  parent = ensParent(),
): Promise<ResolvedAgent> {
  const name = toEnsName(input, parent);
  const [addrs, texts] = await Promise.all([
    Promise.all(
      EVM_CHAINS.map(
        async (k) => [k, await client.getEnsAddress({ name, coinType: coinTypeFor(k) })] as const,
      ),
    ),
    Promise.all(
      Object.values(TEXT_KEYS).map(
        async (key) => [key, await client.getEnsText({ name, key })] as const,
      ),
    ),
  ]);
  const addresses: Partial<Record<EvmChainKey, Address>> = {};
  for (const [k, a] of addrs) if (a) addresses[k] = a;
  const textRecords: Record<string, string> = {};
  for (const [k, v] of texts) if (v) textRecords[k] = v;
  const found = Object.keys(addresses).length + Object.keys(textRecords).length > 0;
  return { name, found, addresses, texts: textRecords };
}

/** Resolver calldata that writes every record for `name` (one multicall). */
export function encodeRecordCalls(name: string, records: AgentRecords): Hex[] {
  const dns = toHex(packetToBytes(name));
  const calls: Hex[] = [];
  for (const k of EVM_CHAINS) {
    const a = records.addresses[k];
    if (a)
      calls.push(
        encodeFunctionData({
          abi: RESOLVER_ABI,
          functionName: 'setAddress',
          args: [dns, coinTypeFor(k), a],
        }),
      );
  }
  for (const [key, value] of Object.entries(records.texts)) {
    calls.push(
      encodeFunctionData({ abi: RESOLVER_ABI, functionName: 'setText', args: [dns, key, value] }),
    );
  }
  return calls;
}

export interface RegisterInput {
  handle: string;
  owner: Address;
  records: AgentRecords;
  /** Default true. Live writes also need ENS_REGISTER_LIVE=true. */
  dryRun?: boolean;
}
export interface RegisterResult {
  name: string;
  resolver: Address;
  to: Address;
  data: Hex;
  calls: number;
  live: boolean;
  signer?: Address;
  txHash?: Hex;
}
export interface EnsDeps {
  env?: Env;
  client?: EnsReader;
  wallet?: EnsWriter;
  /** Log source for `findNameByOwner`. Default: mainnet RPC, unless a custom `client` is injected. */
  logs?: LogReader;
}

export function walletFromEnv(env: Env): EnsWriter {
  const pk = env.AGENT_PRIVATE_KEY?.trim();
  if (!pk) throw new EnsError('no_signer', 'AGENT_PRIVATE_KEY is not set');
  const [url] = rpcUrlsFor('ethereum', env);
  const w = createWalletClient({
    account: privateKeyToAccount(pk as Hex),
    chain: mainnet,
    transport: http(url),
  });
  return { account: w.account, sendTransaction: (a) => w.sendTransaction(a) };
}

/**
 * Write `<handle>.<parent>`'s records to the parent's ENSv2 Permissioned Resolver on mainnet.
 * Dry run (default) only builds the transaction. Broadcasting requires dryRun:false AND
 * ENS_REGISTER_LIVE=true AND an AGENT_PRIVATE_KEY holding the setter roles (SETUP.md).
 */
export async function registerAgent(
  input: RegisterInput,
  deps: EnsDeps = {},
): Promise<RegisterResult> {
  const env = deps.env ?? process.env;
  const client = deps.client ?? mainnetClient(env);
  const parent = ensParent(env);
  const name = agentName(input.handle, parent);
  const existing = await client.getEnsText({ name, key: TEXT_KEYS.owner });
  // v1 never overwrites: updates need an owner signature (follow-up).
  if (existing) throw new EnsError('name_taken', `${name} is already registered to ${existing}`);
  const resolver =
    (env.ENS_RESOLVER?.trim() as Address | undefined) ||
    (await client.getEnsResolver({ name: parent }));
  const calls = encodeRecordCalls(name, {
    ...input.records,
    texts: { ...input.records.texts, [TEXT_KEYS.owner]: input.owner },
  });
  // Log-free reverse lookup: phlux.agent.<owner> = <label> on the parent, in the same multicall.
  calls.push(
    encodeFunctionData({
      abi: RESOLVER_ABI,
      functionName: 'setText',
      args: [
        toHex(packetToBytes(parent)),
        reverseKey(input.owner),
        name.slice(0, name.indexOf('.')),
      ],
    }),
  );
  const data = encodeFunctionData({ abi: RESOLVER_ABI, functionName: 'multicall', args: [calls] });
  const result: RegisterResult = {
    name,
    resolver,
    to: resolver,
    data,
    calls: calls.length,
    live: false,
  };
  if (input.dryRun !== false) return result;

  if (!isLive('ENS_REGISTER_LIVE', env as Record<string, string | undefined>)) {
    throw new EnsError(
      'live_disabled',
      'refusing to broadcast: set ENS_REGISTER_LIVE=true to register on mainnet',
    );
  }
  const wallet = deps.wallet ?? walletFromEnv(env);
  const signer = wallet.account.address;
  const allowed = await client.readContract({
    address: resolver,
    abi: RESOLVER_ABI,
    functionName: 'hasRootRoles',
    args: [ROLE_SET_ADDRESS | ROLE_SET_TEXT, signer],
  });
  if (!allowed)
    throw new EnsError(
      'signer_not_authorized',
      `${signer} lacks setter roles on ${resolver} (SETUP.md step 2)`,
    );
  const txHash = await wallet.sendTransaction({ to: resolver, data });
  return { ...result, live: true, signer, txHash };
}

/** Record a name we just registered (or saw) for `owner`, so lookups on this instance see it at once. */
export const rememberName = (owner: Address, name: string) => ownerNames.set(owner, name);

/**
 * The Phlux agent name owned by `owner`, without depending on old logs:
 *   (a) text `phlux.agent.<owner>` on the parent → `<handle>.<parent>`;
 *   (b) the default handle `p<8hex>`;
 *   (c) the resolver-log scan (best effort; only with a log reader: the default mainnet one when no
 *       custom `client` is injected).
 * Every candidate must still have phlux.owner == owner. Cached in memory: hits 10 min, misses 1 min.
 */
export async function findNameByOwner(owner: Address, deps: EnsDeps = {}): Promise<string | null> {
  const cached = ownerNames.get(owner);
  if (cached !== undefined) return cached;
  const env = deps.env ?? process.env;
  const parent = ensParent(env);
  const client = deps.client ?? mainnetClient(env);
  const want = owner.toLowerCase();
  const ownedBy = async (handle: string | null | undefined): Promise<string | null> => {
    if (!handle) return null;
    let name: string;
    try {
      name = agentName(handle, parent);
    } catch {
      return null;
    }
    const live = await client.getEnsText({ name, key: TEXT_KEYS.owner });
    return live?.toLowerCase() === want ? name : null;
  };
  let name =
    (await ownedBy(await client.getEnsText({ name: parent, key: reverseKey(owner) }))) ??
    (await ownedBy(defaultHandle(owner)));
  const logs = deps.logs ?? (deps.client ? null : mainnetLogReader(env));
  if (!name && logs) {
    const resolver =
      (env.ENS_RESOLVER?.trim() as Address | undefined) ||
      (await client.getEnsResolver({ name: parent }));
    name = await scanNameByOwner(owner, {
      logs,
      resolver,
      env,
      ownerOf: (n) => client.getEnsText({ name: n, key: TEXT_KEYS.owner }),
    }).catch(() => null);
  }
  ownerNames.set(owner, name);
  return name;
}
