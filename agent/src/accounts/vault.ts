// PhluxVaultFactory access: predict an owner's vault, check which chains have it, plan createVault.
// Contract: contracts/src/PhluxVaultFactory.sol (salt = keccak256(abi.encode(owner)); same address
// on every chain). createVault only accepts msg.sender == owner or the factory admin, so Phlux never
// broadcasts it: the owner (human wallet or x402 agent wallet) signs the returned unsigned tx.
import {
  createPublicClient,
  defineChain,
  encodeAbiParameters,
  encodeFunctionData,
  fallback,
  getContractAddress,
  http,
  keccak256,
  parseAbi,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { VAULT_CHAINS, getChain, rpcUrlsFor, type VaultChainKey } from '@phlux/config';

// Vault chains come from @phlux/config (Base, Robinhood, Arbitrum; Ethereum is quote-only).
export { VAULT_CHAINS };
export type VaultChain = VaultChainKey;
type Env = Record<string, string | undefined>;

export const FACTORY_ABI = parseAbi([
  'function createVault(address owner, address agent) returns (address vault)',
  'function predictVault(address owner) view returns (address)',
]);

/**
 * Live PhluxVaultFactory, same address on Base, Arbitrum and Robinhood (admin
 * 0x9f90F409384F5c6b49537D4A6d5bD277b1C0f967). Source: contracts/deployments/*.json (WP-08 deploy).
 * TODO: read `factoryFor(chain)` from @phlux/config once #55 lands.
 */
export const DEFAULT_VAULT_FACTORY: Address = '0x29280D2DB68C4Ed9087C1f5DA64876c030A01199';

/** Account settings read from env (never set by this module). */
export interface VaultConfig {
  factory?: Address;
  /** keccak256(PhluxVault creation code): enables offline CREATE2 prediction. */
  initCodeHash?: Hex;
  /** Phlux trade-only agent key written into new vaults. */
  agent?: Address;
  agentSource?: 'PHLUX_AGENT_ADDRESS' | 'AGENT_PRIVATE_KEY';
}

const addr = (v?: string) =>
  v && /^0x[0-9a-fA-F]{40}$/.test(v.trim()) ? (v.trim() as Address) : undefined;

export function vaultConfig(env: Env = process.env): VaultConfig {
  const hash = env.VAULT_INIT_CODE_HASH?.trim();
  const explicit = addr(env.PHLUX_AGENT_ADDRESS);
  let derived: Address | undefined;
  const key = env.AGENT_PRIVATE_KEY?.trim();
  if (!explicit && key) {
    try {
      derived = privateKeyToAccount(key as Hex).address;
    } catch {
      derived = undefined; // malformed key: treated as unset
    }
  }
  const agent = explicit ?? derived;
  return {
    factory: addr(env.VAULT_FACTORY_ADDRESS) ?? DEFAULT_VAULT_FACTORY,
    initCodeHash: hash && /^0x[0-9a-fA-F]{64}$/.test(hash) ? (hash as Hex) : undefined,
    ...(agent
      ? { agent, agentSource: explicit ? 'PHLUX_AGENT_ADDRESS' : 'AGENT_PRIVATE_KEY' }
      : {}),
  };
}

/** The chain calls this module makes; tests pass a mock. */
export interface VaultChainClient {
  getCode(chain: VaultChain, address: Address): Promise<Hex | undefined>;
  predict(chain: VaultChain, factory: Address, owner: Address): Promise<Address>;
}

export const vaultSalt = (owner: Address): Hex =>
  keccak256(encodeAbiParameters([{ type: 'address' }], [owner]));

/** Same formula as PhluxVaultFactory.predictVault. */
export const predictOffline = (factory: Address, owner: Address, initCodeHash: Hex): Address =>
  getContractAddress({
    opcode: 'CREATE2',
    from: factory,
    salt: vaultSalt(owner),
    bytecodeHash: initCodeHash,
  });

const viemChain = (c: VaultChain, env: Env) => {
  const cfg = getChain(c);
  const urls = rpcUrlsFor(c, env);
  return defineChain({
    id: cfg.chainId!,
    name: cfg.name,
    nativeCurrency: { name: cfg.nativeSymbol, symbol: cfg.nativeSymbol, decimals: 18 },
    rpcUrls: { default: { http: urls } },
  });
};

export function rpcVaultClient(env: Env = process.env): VaultChainClient {
  const pub = (c: VaultChain) =>
    createPublicClient({
      chain: viemChain(c, env),
      transport: fallback(rpcUrlsFor(c, env).map((u) => http(u))),
    });
  return {
    getCode: (c, address) => pub(c).getCode({ address }),
    predict: (c, factory, owner) =>
      pub(c).readContract({
        address: factory,
        abi: FACTORY_ABI,
        functionName: 'predictVault',
        args: [owner],
      }),
  };
}

/** Vault address: offline CREATE2 when the init-code hash is known, else eth_call on the first chain that answers. */
export async function predictVault(
  owner: Address,
  cfg: VaultConfig,
  client: VaultChainClient,
): Promise<Address | null> {
  if (!cfg.factory) return null;
  if (cfg.initCodeHash) return predictOffline(cfg.factory, owner, cfg.initCodeHash);
  for (const c of VAULT_CHAINS) {
    const a = await client.predict(c, cfg.factory, owner).catch(() => null);
    if (a) return a;
  }
  return null;
}

export async function deployedOn(
  vault: Address,
  client: VaultChainClient,
): Promise<Record<VaultChain, boolean>> {
  const rows = await Promise.all(
    VAULT_CHAINS.map(async (c) => {
      const code = await client.getCode(c, vault).catch(() => undefined);
      return [c, !!code && code !== '0x'] as const;
    }),
  );
  return Object.fromEntries(rows) as Record<VaultChain, boolean>;
}

export interface CreateVaultPlan {
  chain: VaultChain;
  chainId: number;
  /** `sign`: an unsigned tx for the owner to send (the factory only accepts the owner or its admin). */
  status: 'exists' | 'sign' | 'not-configured';
  /** Who must sign: the owner. */
  from?: Address;
  to?: Address;
  data?: Hex;
  value?: '0';
  note?: string;
}

/** One unsigned createVault(owner, agent) per chain without a vault. Never broadcasts. */
export function planCreateVaults(
  owner: Address,
  chains: readonly VaultChain[],
  deployed: Record<VaultChain, boolean>,
  cfg: VaultConfig,
): CreateVaultPlan[] {
  return chains.map((chain): CreateVaultPlan => {
    const chainId = getChain(chain).chainId!;
    if (deployed[chain]) return { chain, chainId, status: 'exists' };
    if (!cfg.factory || !cfg.agent)
      return {
        chain,
        chainId,
        status: 'not-configured',
        note: cfg.factory
          ? 'no Phlux agent address: set PHLUX_AGENT_ADDRESS (or AGENT_PRIVATE_KEY)'
          : 'VAULT_FACTORY_ADDRESS is not set',
      };
    const data = encodeFunctionData({
      abi: FACTORY_ABI,
      functionName: 'createVault',
      args: [owner, cfg.agent],
    });
    return { chain, chainId, status: 'sign', from: owner, to: cfg.factory, data, value: '0' };
  });
}
