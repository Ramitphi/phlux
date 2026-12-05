// Accounts (WP-36): one core for both front doors (web OwnerAuth, x402 payer). An account is an
// owner EVM address + its PhluxVault (same address on every chain) + an optional ENS name.
// See README.md for env vars.
import type { Address } from 'viem';
import type { ChainKey, Side } from '@phlux/config';
import {
  EnsError,
  agentName,
  buildRecords,
  ensParent,
  registerAgent,
  resolveAgent,
  TEXT_KEYS,
  type EnsDeps,
  type RegisterResult,
} from '../ens';
import { RegistrationLimiter, maxPerDay } from '../ens/limits';
import { quotePipeline, type PipelineDeps, type PipelineResponse } from '../pipeline';
import { parseIntent, type Llm } from '../planner';
import {
  VAULT_CHAINS,
  deployedOn,
  planCreateVaults,
  predictVault,
  type CreateVaultPlan,
  type VaultChain,
  type VaultChainClient,
  type VaultConfig,
} from './vault';

export * from './auth';
export * from './vault';

export interface Account {
  owner: Address;
  /** null when VAULT_FACTORY_ADDRESS is not set (or no chain answered predictVault). */
  vault: Address | null;
  deployed: Record<VaultChain, boolean>;
  ens?: string;
}

export interface AccountDeps {
  vault: VaultConfig;
  chain: VaultChainClient;
  ens?: EnsDeps;
  /** owner (lowercase) → handle opened through this instance. In-memory hint; ENS is the source of truth. */
  handles?: Map<string, string>;
  baseUrl?: string;
  /** Gas guard for live ENS registrations (1 per owner per day + ENS_MAX_REGISTRATIONS_PER_DAY). */
  ensLimiter?: RegistrationLimiter;
}

/** ENS outcome of opening an account with a handle. Never fails the account call. */
export type OpenEns = {
  status: 'sent' | 'dry-run' | 'taken' | 'limited' | 'error';
  name?: string;
  txHash?: string;
  txUrl?: string;
  ensUrl?: string;
  message?: string;
  /** Present for dry runs and live sends: the records written (or that would be). */
  records?: unknown;
} & Partial<RegisterResult>;

const NONE = Object.fromEntries(VAULT_CHAINS.map((c) => [c, false])) as Record<VaultChain, boolean>;

/** ENS name for `owner` if `handle` (or a handle opened here) resolves with phlux.owner = owner. */
async function ensFor(
  owner: Address,
  deps: AccountDeps,
  handle?: string,
): Promise<string | undefined> {
  const h = handle ?? deps.handles?.get(owner.toLowerCase());
  if (!h) return undefined;
  const r = await resolveAgent(h, deps.ens?.client, ensParent(deps.ens?.env)).catch(() => null);
  return r?.found && r.texts[TEXT_KEYS.owner]?.toLowerCase() === owner.toLowerCase()
    ? r.name
    : undefined;
}

export async function accountFor(
  owner: Address,
  deps: AccountDeps,
  opts: { handle?: string } = {},
): Promise<Account> {
  const vault = await predictVault(owner, deps.vault, deps.chain);
  const [deployed, ens] = await Promise.all([
    vault ? deployedOn(vault, deps.chain) : NONE,
    ensFor(owner, deps, opts.handle),
  ]);
  return { owner, vault, deployed, ...(ens ? { ens } : {}) };
}

export interface OpenResult {
  account: Account;
  /** Unsigned createVault txs for the owner to sign and send (one per chain without a vault). */
  vaults: CreateVaultPlan[];
  /** Agent key written into new vaults, or null with a warning when none is configured. */
  agent: { address: string; source: string } | { address: null; warning: string };
  /** `<handle>.phluxtrade.eth`: registered live with the agent key when ENS_REGISTER_LIVE=true, else a dry run. */
  ens?: OpenEns;
}

const limiters = new WeakMap<AccountDeps, RegistrationLimiter>();

/**
 * Register `<handle>.<parent>` for `owner`, pointing base/robinhood/arbitrum at the vault (deterministic,
 * so it is fine before the createVault tx is mined) and ethereum at the owner. Live (agent key pays gas)
 * when ENS_REGISTER_LIVE=true, behind the gas guard; else a dry run. Errors become a status, never a throw.
 */
async function openEns(
  owner: Address,
  handle: string,
  vault: Address | null,
  deps: AccountDeps,
  baseUrl?: string,
): Promise<OpenEns> {
  const env = deps.ens?.env ?? process.env;
  const parent = ensParent(env);
  const name = agentName(handle, parent);
  const addresses: Record<string, Address> = { ethereum: owner };
  if (vault) for (const c of VAULT_CHAINS) addresses[c] = vault;
  const records = buildRecords(
    { handle, owner, baseUrl: deps.baseUrl ?? baseUrl ?? 'https://phlux.app', addresses },
    parent,
  );
  const live = env.ENS_REGISTER_LIVE === 'true';
  let limiter: RegistrationLimiter | undefined;
  if (live) {
    limiter = deps.ensLimiter ?? limiters.get(deps);
    if (!limiter) limiters.set(deps, (limiter = new RegistrationLimiter(maxPerDay(env))));
    const hit = limiter.reserve(owner);
    if (hit)
      return {
        status: 'limited',
        name,
        message:
          hit === 'owner'
            ? 'one live ENS registration per owner per day'
            : 'daily ENS registration budget used up; try tomorrow',
      };
  }
  try {
    const tx = await registerAgent({ handle, owner, records, dryRun: !live }, deps.ens);
    deps.handles?.set(owner.toLowerCase(), handle);
    if (!tx.live || !tx.txHash) return { status: 'dry-run', ...tx, records };
    return {
      status: 'sent',
      name: tx.name,
      txHash: tx.txHash,
      txUrl: `https://etherscan.io/tx/${tx.txHash}`,
      ensUrl: `https://app.ens.domains/${tx.name}`,
      records,
    };
  } catch (e) {
    limiter?.release(owner);
    const message = e instanceof Error ? e.message : String(e);
    if (e instanceof EnsError && e.code === 'name_taken') return { status: 'taken', name, message };
    return { status: 'error', name, message };
  }
}

export async function openAccount(
  owner: Address,
  opts: { handle?: string; chains?: readonly VaultChain[]; baseUrl?: string },
  deps: AccountDeps,
): Promise<OpenResult> {
  const account = await accountFor(owner, deps);
  const chains = opts.chains?.length ? opts.chains : VAULT_CHAINS;
  const vaults = planCreateVaults(owner, chains, account.deployed, deps.vault);
  const agent: OpenResult['agent'] = deps.vault.agent
    ? { address: deps.vault.agent, source: deps.vault.agentSource ?? 'config' }
    : {
        address: null,
        warning: 'no Phlux agent address: set PHLUX_AGENT_ADDRESS or AGENT_PRIVATE_KEY',
      };
  const out: OpenResult = { account, vaults, agent };
  if (opts.handle) out.ens = await openEns(owner, opts.handle, account.vault, deps, opts.baseUrl);
  return out;
}

export type TradeIntentInput =
  { text: string } | { asset: string; side: Side; notionalUsd: number };

export interface ExecuteRequest {
  owner: Address;
  vault: Address;
  chain: ChainKey;
  venue: string;
  asset: string;
  side: Side;
  notionalUsd: number;
  pipeline: PipelineResponse;
  /** Default true; the executor's own live gates still apply when false. */
  dryRun: boolean;
}
/** Executor outcome, passed through as-is (e.g. dry_run, sent, needs_rebalance, blocked). */
export interface ExecuteResult {
  status: string;
  txHash?: string;
  [key: string]: unknown;
  plan?: unknown;
  message?: string;
}
/** Executor seam (WP-17 builds the real one: calldata → PhluxVault.execute). */
export type ExecuteFn = (req: ExecuteRequest) => Promise<ExecuteResult>;

export const notConfiguredExecute: ExecuteFn = async (req) => ({
  status: 'not-configured',
  message: 'executor not wired; this is the plan it would run',
  plan: {
    vault: req.vault,
    chain: req.chain,
    venue: req.venue,
    asset: req.asset,
    side: req.side,
    notionalUsd: req.notionalUsd,
  },
});

export interface TradeIntentResult {
  owner: Address;
  vault: Address | null;
  intent: { asset: string; side: Side; notionalUsd: number; action: string };
  pipeline: PipelineResponse;
  decision: PipelineResponse['decision'];
  execution: ExecuteResult | { status: 'skipped'; reason: string };
}

export class IntentError extends Error {
  constructor(
    readonly code: 'unknown_asset' | 'no_asset',
    message: string,
  ) {
    super(message);
  }
}

/** Parse → quote pipeline with the owner's vault (real cash-move cost) → policy → injected execute. */
export async function tradeIntent(
  owner: Address,
  input: TradeIntentInput,
  execute: ExecuteFn,
  deps: AccountDeps & { pipeline: PipelineDeps; llm?: Llm | null },
  opts: { dryRun?: boolean } = {},
): Promise<TradeIntentResult> {
  let intent: TradeIntentResult['intent'];
  if ('text' in input) {
    const parsed = await parseIntent(input.text, { llm: deps.llm }).catch((e: Error) => {
      throw new IntentError('unknown_asset', e.message);
    });
    const i = parsed.intent;
    if (!i.asset) throw new IntentError('no_asset', 'the message names no asset to trade');
    intent = { asset: i.asset, side: i.side, notionalUsd: i.notionalUsd, action: i.action };
  } else {
    intent = {
      asset: input.asset.toUpperCase(),
      side: input.side,
      notionalUsd: input.notionalUsd,
      action: input.side,
    };
  }
  const vault = await predictVault(owner, deps.vault, deps.chain);
  const pipeline = await quotePipeline(
    {
      asset: intent.asset,
      side: intent.side,
      notionalUsd: intent.notionalUsd,
      ...(vault ? { vault } : {}),
    },
    deps.pipeline,
  );
  const best = pipeline.ranked[0];
  let execution: TradeIntentResult['execution'];
  if (intent.action === 'quote') execution = { status: 'skipped', reason: 'quote only' };
  else if (pipeline.decision !== 'execute')
    execution = { status: 'skipped', reason: `decision: ${pipeline.decision}` };
  else if (!vault)
    execution = { status: 'skipped', reason: 'no vault: VAULT_FACTORY_ADDRESS is not set' };
  else if (!best || pipeline.source !== 'live')
    execution = { status: 'skipped', reason: 'no live venue' };
  else
    execution = await execute({
      owner,
      vault,
      chain: best.chain,
      venue: best.venue,
      asset: intent.asset,
      side: intent.side,
      notionalUsd: intent.notionalUsd,
      pipeline,
      dryRun: opts.dryRun !== false,
    });
  return { owner, vault, intent, pipeline, decision: pipeline.decision, execution };
}
