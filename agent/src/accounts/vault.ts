// PhluxVaultFactory access: predict an owner's vault, check which chains have it, plan createVault.
// Contract: contracts/src/PhluxVaultFactory.sol (salt = keccak256(abi.encode(owner)); same address
// on every chain). Read-only by default; broadcasting needs VAULTS_LIVE=true + factory admin key.
import {
  createPublicClient,
  createWalletClient,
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
import { getChain, rpcUrlsFor } from '@phlux/config';

// Builder decision (WP-38): vaults on Base, Robinhood, Arbitrum; Ethereum is quote-only.
// TODO(WP-38c): switch to the config-level VAULT_CHAINS once it lands in @phlux/config.
export const VAULT_CHAINS = ['base', 'robinhood', 'arbitrum'] as const;
export type VaultChain = (typeof VAULT_CHAINS)[number];
type Env = Record<string, string | undefined>;

export const FACTORY_ABI = parseAbi([
  'function createVault(address owner, address agent) returns (address vault)',
  'function predictVault(address owner) view returns (address)',
]);

/** Account settings read from env (never set by this module). */
export interface VaultConfig {
  factory?: Address;
  /** keccak256(PhluxVault creation code): enables offline CREATE2 prediction. */
  initCodeHash?: Hex;
  /** Phlux trade-only agent key written into new vaults. */
  agent?: Address;
  live: boolean;
  adminKey?: Hex;
}

const addr = (v?: string) =>
  v && /^0x[0-9a-fA-F]{40}$/.test(v.trim()) ? (v.trim() as Address) : undefined;

export function vaultConfig(env: Env = process.env): VaultConfig {
  const key = env.AGENT_PRIVATE_KEY?.trim();
  const hash = env.VAULT_INIT_CODE_HASH?.trim();
  return {
    factory: addr(env.VAULT_FACTORY_ADDRESS),
    initCodeHash: hash && /^0x[0-9a-fA-F]{64}$/.test(hash) ? (hash as Hex) : undefined,
    agent: addr(env.PHLUX_AGENT_ADDRESS),
    live: env.VAULTS_LIVE?.trim() === 'true',
    adminKey: key ? (key as Hex) : undefined,
  };
}

/** The chain calls this module makes; tests pass a mock. */
export interface VaultChainClient {
  getCode(chain: VaultChain, address: Address): Promise<Hex | undefined>;
  predict(chain: VaultChain, factory: Address, owner: Address): Promise<Address>;
  send?(chain: VaultChain, to: Address, data: Hex, key: Hex): Promise<Hex>;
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
    send: (c, to, data, key) =>
      createWalletClient({
        account: privateKeyToAccount(key),
        chain: viemChain(c, env),
        transport: http(rpcUrlsFor(c, env)[0]),
      }).sendTransaction({ to, data }),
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
  status: 'exists' | 'dry-run' | 'sent' | 'failed' | 'not-configured';
  to?: Address;
  data?: Hex;
  txHash?: Hex;
  note?: string;
}

/** One createVault(owner, agent) per chain. Broadcasts only when cfg.live and the admin key are set. */
export async function planCreateVaults(
  owner: Address,
  chains: readonly VaultChain[],
  deployed: Record<VaultChain, boolean>,
  cfg: VaultConfig,
  client: VaultChainClient,
): Promise<CreateVaultPlan[]> {
  return Promise.all(
    chains.map(async (chain): Promise<CreateVaultPlan> => {
      const chainId = getChain(chain).chainId!;
      if (deployed[chain]) return { chain, chainId, status: 'exists' };
      if (!cfg.factory || !cfg.agent)
        return {
          chain,
          chainId,
          status: 'not-configured',
          note: `${cfg.factory ? 'PHLUX_AGENT_ADDRESS' : 'VAULT_FACTORY_ADDRESS'} is not set`,
        };
      const data = encodeFunctionData({
        abi: FACTORY_ABI,
        functionName: 'createVault',
        args: [owner, cfg.agent],
      });
      const plan: CreateVaultPlan = { chain, chainId, status: 'dry-run', to: cfg.factory, data };
      if (!cfg.live || !cfg.adminKey || !client.send) {
        plan.note =
          'dry run: the owner can send this tx (owner or factory admin may call createVault)';
        return plan;
      }
      try {
        return {
          ...plan,
          status: 'sent',
          txHash: await client.send(chain, cfg.factory, data, cfg.adminKey),
        };
      } catch (e) {
        return { ...plan, status: 'failed', note: e instanceof Error ? e.message : String(e) };
      }
    }),
  );
}
