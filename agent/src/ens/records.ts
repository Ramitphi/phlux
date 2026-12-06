// Record schema for Phlux VAULT names (<handle>.phluxtrade.eth). Pure: no network.
// There is one Phlux agent (the fund manager); its own ENS identity is the parent name (see manager.ts).
// Each <handle>.<parent> names one user's vault and points back at the manager via `phlux.manager`.
// Keys follow ENSIP-26 (agent records, Draft) where one exists, ENSIP-5 for url/description,
// and `phlux.*` otherwise. ENSIP-26: https://docs.ens.domains/ensip/26
// Addresses use ENSIP-9/11 coin types: https://docs.ens.domains/ensip/11
import { normalize } from 'viem/ens';
import { toCoinType, type Address } from 'viem';
import { ASSETS, CHAINS, VAULT_CHAINS } from '@phlux/config';

/** Parent name the builder registered via the ENSv2 ETHRegistrar (spikes/wp-06-data/out/ens.json). */
export const DEFAULT_ENS_PARENT = 'phluxtrade.eth';

/**
 * Chains with an address record: Ethereum (coin type 60, the default address most ENS clients read;
 * no vault there) plus every vault chain from @phlux/config.
 */
export const EVM_CHAINS = ['ethereum', ...VAULT_CHAINS] as const;
export type EvmChainKey = (typeof EVM_CHAINS)[number];

/** ENSIP-11 coin type for a chain key (Ethereum = 60, others 0x80000000 | chainId). */
export const coinTypeFor = (k: EvmChainKey): bigint => toCoinType(CHAINS[k].chainId as number);

export const TEXT_KEYS = {
  description: 'description',
  url: 'url', // public profile page on the website
  context: 'agent-context', // ENSIP-26: JSON summary
  endpointWeb: 'agent-endpoint[web]', // ENSIP-26: x402 HTTP API
  endpointA2a: 'agent-endpoint[a2a]', // ENSIP-26: A2A agent card
  hcsTopic: 'phlux.hcs.topic',
  hederaAccount: 'phlux.hedera.account',
  capabilities: 'phlux.capabilities', // comma-separated
  assets: 'phlux.assets', // comma-separated tickers
  owner: 'phlux.owner',
  manager: 'phlux.manager', // the fund-manager agent's ENS name (the parent)
} as const;

/** Text key on the PARENT name mapping an owner to its handle (log-free reverse lookup, WP-47). */
export const reverseKey = (owner: string) => `phlux.agent.${owner.toLowerCase()}`;

/** Default handle when none is chosen: `p` + the first 8 hex chars of the owner (the /v1/buy default). */
export const defaultHandle = (owner: string) => `p${owner.slice(2, 10).toLowerCase()}`;

/** The Phlux website; each vault has a profile page at `<web>/<handle>` (WP-46). */
export const DEFAULT_WEB_URL = 'https://phlux-kappa.vercel.app';
export const publicWebUrl = (env: Record<string, string | undefined> = process.env) =>
  (env.PUBLIC_WEB_URL?.trim() || DEFAULT_WEB_URL).replace(/\/+$/, '');

export const DEFAULT_CAPABILITIES = ['quote', 'rank', 'trade', 'rebalance'];

export interface AgentProfile {
  handle: string;
  owner: Address;
  /** Public base URL of the Phlux API (e.g. PUBLIC_BASE_URL). */
  baseUrl: string;
  /** Website base for the profile `url` record. Default: PUBLIC_WEB_URL, else DEFAULT_WEB_URL. */
  webUrl?: string;
  /** Vault address per EVM chain (Ethereum: the owner). */
  addresses?: Partial<Record<EvmChainKey, Address>>;
  hederaAccountId?: string;
  hcsTopicId?: string;
  capabilities?: string[];
  assets?: string[];
}

export interface AgentRecords {
  addresses: Partial<Record<EvmChainKey, Address>>;
  texts: Record<string, string>;
}

/** `alice` -> `alice.phluxtrade.eth`. Labels: 3-32 chars of a-z, 0-9, '-'. */
export function agentName(handle: string, parent = DEFAULT_ENS_PARENT): string {
  const label = normalize(handle.trim());
  if (!/^[a-z0-9-]{3,32}$/.test(label)) throw new Error(`invalid handle "${handle}"`);
  return `${label}.${normalize(parent)}`;
}

/** A bare handle becomes a subname of `parent`; a dotted name is taken as a full ENS name. */
export const toEnsName = (input: string, parent = DEFAULT_ENS_PARENT): string =>
  input.includes('.') ? normalize(input.trim()) : agentName(input, parent);

export function buildRecords(agent: AgentProfile, parent = DEFAULT_ENS_PARENT): AgentRecords {
  const name = agentName(agent.handle, parent);
  const base = agent.baseUrl.replace(/\/+$/, '');
  const capabilities = agent.capabilities ?? DEFAULT_CAPABILITIES;
  const assets = agent.assets ?? [...new Set(ASSETS.map((a) => a.symbol))];
  const card = `${base}/.well-known/agent.json`;
  const api = `${base}/v1`;
  const web = (agent.webUrl ?? publicWebUrl()).replace(/\/+$/, '');
  const label = name.slice(0, name.indexOf('.'));
  // Endpoint keys stay: the web profile page reads them, and they already point at the shared
  // API of the one manager agent that trades this vault.
  const texts: Record<string, string> = {
    [TEXT_KEYS.description]: `Phlux vault ${name}, managed by ${normalize(parent)}`,
    [TEXT_KEYS.manager]: normalize(parent),
    [TEXT_KEYS.url]: `${web}/${label}`,
    [TEXT_KEYS.endpointWeb]: api,
    [TEXT_KEYS.endpointA2a]: card,
    [TEXT_KEYS.context]: JSON.stringify({ name, capabilities, assets, payments: 'x402' }),
    [TEXT_KEYS.capabilities]: capabilities.join(','),
    [TEXT_KEYS.assets]: assets.join(','),
    [TEXT_KEYS.owner]: agent.owner,
  };
  if (agent.hcsTopicId) texts[TEXT_KEYS.hcsTopic] = agent.hcsTopicId;
  if (agent.hederaAccountId) texts[TEXT_KEYS.hederaAccount] = agent.hederaAccountId;
  return { addresses: { ...agent.addresses }, texts };
}
