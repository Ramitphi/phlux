// One-click buy (WP-43): the user signs once (a USDC permit, or an OwnerAuth when the vault already
// holds the cash) and the server does the rest: create the vault (admin key), register the ENS name
// (agent key, mainnet), fund the vault (agent key submits the owner's EIP-3009 transfer to the vault,
// or the legacy permit + transferFrom), and trade
// (WP-17 executor). Every write has its own live gate; with the gates off each step returns its plan.
// See README.md.
import { encodeFunctionData, getAddress, type Address, type Hex } from 'viem';
import { getChain, tokensFor, type ChainKey } from '@phlux/config';
import {
  FACTORY_ABI,
  NonceStore,
  verifyOwnerAuth,
  AuthError,
  type ExecuteFn,
  type ExecuteResult,
  type OwnerAuth,
  type VaultConfig,
} from '../accounts';
import {
  EnsError,
  TEXT_KEYS,
  agentName,
  buildRecords,
  defaultHandle,
  ensParent,
  findNameByOwner,
  mainnetClient,
  registerAgent,
  rememberName,
  type EnsDeps,
} from '../ens';
import { RegistrationLimiter } from '../ens/limits';
import {
  quotePipeline,
  type PipelineDeps,
  type PipelineResponse,
  type RankedRow,
} from '../pipeline';
import type { BuyChain } from './chain';
import { readKey } from './keys';
import {
  PERMIT_ABI,
  PermitError,
  cashToken,
  permitCalldata,
  transferFromCalldata,
  verifyPermit,
  type Permit,
} from './permit';
import {
  AuthorizationError,
  EIP3009_ABI,
  transferWithAuthorizationCalldata,
  verifyAuthorization,
  type Authorization,
} from './eip3009';
import { isLive } from '../live';
import type { VaultDecisionRecord } from '../hedera/hcs/schema';
import type { BridgeResult } from '../scheduler';

export type { Permit } from './permit';
export type { Authorization } from './eip3009';
type Env = Record<string, string | undefined>;

export const BUY_CHAINS = ['base', 'robinhood'] as const;
export type BuyChainKey = (typeof BUY_CHAINS)[number];
/** Chains the user can pay from (WP-63): every vault chain with an EIP-3009 cash token. */
export const FUNDING_CHAINS = ['base', 'robinhood', 'arbitrum'] as const;
export type FundingChainKey = (typeof FUNDING_CHAINS)[number];

export interface BuyRequest {
  asset: string;
  side: 'buy';
  notionalUsd: number;
  chain: BuyChainKey;
  handle?: string;
  permit?: Permit;
  /** EIP-3009 transfer from the owner to their vault; preferred over `permit` when both are sent. */
  authorization?: Authorization;
  auth?: OwnerAuth;
  /**
   * Chain the user pays on (WP-63). Default = `chain`. When it differs, the EIP-3009 transfer funds the
   * vault on `fundingChain`, the agent bridges the cash to the same vault on `chain` and buys there.
   */
  fundingChain?: FundingChainKey;
  /** Trade only; default = !EXECUTE_LIVE. The vault, ENS and fund steps follow their own env gates. */
  dryRun?: boolean;
}

/** The fields the funding steps read: `chain` is the chain the cash is paid on. */
type FundReq = Omit<BuyRequest, 'chain'> & { chain: ChainKey };

export type StepStatus = 'done' | 'sent' | 'skipped' | 'dry-run' | 'error';
export interface Step {
  status: StepStatus;
  message?: string;
  txHash?: Hex;
  txUrl?: string;
  [k: string]: unknown;
}

export interface BuyResult {
  owner: Address;
  vault: Address;
  chain: BuyChainKey;
  steps: {
    vault: Step;
    ens: Step;
    fund: Step;
    trade: ExecuteResult | Step;
    /** Cross-chain funding only: the vault on the funding chain, and the bridge to `chain`. */
    fundingVault?: Step;
    bridge?: Step;
  };
  decision: PipelineResponse['decision'] | null;
  reasons: string[];
  /** Cross-chain funding: the chain the cash came from. */
  fundingChain?: FundingChainKey;
  /** `bridging`: the cash is still on its way; the scheduler buys when it lands. */
  status?: 'bridging';
}

export interface BuyDeps {
  /** Keys already normalized (see keys.ts `normalizedEnv`). */
  env: Env;
  rpc: BuyChain;
  vault: VaultConfig;
  /** Owner → vault (accounts `predictVault`); same address on every chain. */
  vaultOf: (owner: Address) => Promise<Address | null>;
  ens?: EnsDeps;
  /** Owner → existing agent name (one name per owner). Default: ens `findNameByOwner`. */
  findName?: (owner: Address) => Promise<string | null>;
  ensLimiter: RegistrationLimiter;
  /** Gas drain guard for createVault: VAULTS_MAX_PER_DAY (default 20). */
  vaultLimiter: RegistrationLimiter;
  nonces: NonceStore;
  pipeline: PipelineDeps;
  execute: ExecuteFn;
  baseUrl: string;
  now?: () => number;
  /** Cross-chain funding: LI.FI bridge through `vault.bridgeCash` (scheduler/live `bridgeCash`). */
  bridge?: (p: {
    vault: Address;
    from: ChainKey;
    to: ChainKey;
    amount: bigint;
    live: boolean;
  }) => Promise<BridgeResult>;
  /** Publishes the scheduler `pending` record so the next fund-manager run buys when the cash lands. */
  publishPending?: (rec: VaultDecisionRecord) => Promise<void>;
  /** How long the buy waits for bridged cash before handing over to the scheduler (default 10 s). */
  bridgeWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class BuyError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: 400 | 401 | 403 | 503 = 401,
  ) {
    super(message);
  }
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const txUrl = (chain: ChainKey, hash: Hex) => `${getChain(chain).explorerUrl}/tx/${hash}`;
export { defaultHandle } from '../ens';

/** The agent address: the AGENT_PRIVATE_KEY signer (it sends permit/transferFrom), else PHLUX_AGENT_ADDRESS. */
export const agentAddress = (deps: Pick<BuyDeps, 'env' | 'vault'>): Address | null =>
  readKey(deps.env.AGENT_PRIVATE_KEY).address ?? deps.vault.agent ?? null;

/** The one signature: an EIP-3009 authorization or a permit (owner = its signer), else an OwnerAuth. */
export async function authenticate(req: BuyRequest, deps: BuyDeps): Promise<Address> {
  const now = (deps.now ?? Date.now)();
  if (req.authorization) {
    try {
      return await verifyAuthorization(req.authorization, {
        chain: req.fundingChain ?? req.chain,
      });
    } catch (e) {
      if (e instanceof AuthorizationError)
        throw new BuyError(
          `authorization_${e.code}`,
          e.message,
          e.code === 'bad_signature' ? 401 : 400,
        );
      throw e;
    }
  }
  if (req.permit) {
    const agent = agentAddress(deps);
    if (!agent)
      throw new BuyError('no_agent', 'no Phlux agent configured (AGENT_PRIVATE_KEY)', 503);
    try {
      return await verifyPermit(req.permit, {
        chain: req.chain,
        agent,
        rpc: deps.rpc,
        nowSec: Math.floor(now / 1000),
      });
    } catch (e) {
      if (e instanceof PermitError)
        throw new BuyError(
          `permit_${e.code}`,
          e.message,
          e.code === 'rpc' ? 503 : ['nonce_mismatch', 'wrong_token'].includes(e.code) ? 400 : 401,
        );
      throw e;
    }
  }
  if (req.auth) {
    try {
      return await verifyOwnerAuth(req.auth, 'intent', { nonces: deps.nonces, now });
    } catch (e) {
      if (e instanceof AuthError) throw new BuyError(e.code, e.message, 401);
      throw e;
    }
  }
  throw new BuyError('unauthorized', 'send a USDC permit (or auth when the vault holds the cash)');
}

async function vaultStep(
  owner: Address,
  vault: Address,
  chain: ChainKey,
  deps: BuyDeps,
  /** false for the second chain of a cross-chain buy: one vault per owner counts once. */
  limited = true,
) {
  const code = await deps.rpc.getCode(chain, vault).catch(() => undefined);
  if (code && code !== '0x') return { status: 'done', message: 'vault exists' } as Step;
  const agent = agentAddress(deps);
  if (!deps.vault.factory || !agent)
    return { status: 'error', message: 'factory or agent address not configured' } as Step;
  const data = encodeFunctionData({
    abi: FACTORY_ABI,
    functionName: 'createVault',
    args: [owner, agent],
  });
  const plan = { to: deps.vault.factory, data };
  if (!isLive('VAULTS_LIVE', deps.env))
    return { status: 'dry-run', message: 'VAULTS_LIVE is off: createVault not sent', plan } as Step;
  const admin = readKey(deps.env.FACTORY_ADMIN_PRIVATE_KEY);
  if (!admin.key)
    return {
      status: 'error',
      message: 'FACTORY_ADMIN_PRIVATE_KEY missing or invalid',
      plan,
    } as Step;
  const now = (deps.now ?? Date.now)();
  if (limited && deps.vaultLimiter.reserve(owner, now))
    return { status: 'skipped', message: 'daily vault limit reached, try tomorrow' } as Step;
  try {
    const txHash = await deps.rpc.send(chain, admin.key, plan);
    return { status: 'sent', txHash, txUrl: txUrl(chain, txHash) } as Step;
  } catch (e) {
    if (limited) deps.vaultLimiter.release(owner, now);
    return { status: 'error', message: `createVault failed: ${msg(e)}`, plan } as Step;
  }
}

async function ensStep(owner: Address, vault: Address, wanted: string | undefined, deps: BuyDeps) {
  const env = deps.ens?.env ?? deps.env;
  const parent = ensParent(env);
  // One name per owner: an existing name wins and `handle` is ignored.
  const find = deps.findName ?? ((o: Address) => findNameByOwner(o, { ...deps.ens, env }));
  let owned: string | null;
  try {
    owned = await find(owner);
  } catch (e) {
    return { status: 'error', message: `ENS owner lookup failed: ${msg(e)}` } as Step;
  }
  if (owned) return { status: 'done', name: owned, message: 'owner already has a name' } as Step;
  const handle = wanted ?? defaultHandle(owner);
  let name: string;
  try {
    name = agentName(handle, parent);
  } catch (e) {
    return { status: 'error', message: msg(e) } as Step;
  }
  const client = deps.ens?.client ?? mainnetClient(env);
  try {
    const existing = await client.getEnsText({ name, key: TEXT_KEYS.owner });
    if (existing?.toLowerCase() === owner.toLowerCase()) {
      rememberName(owner, name);
      return { status: 'done', name, message: 'already registered to this owner' } as Step;
    }
    if (existing) return { status: 'skipped', name, message: `name taken by ${existing}` } as Step;
  } catch (e) {
    return { status: 'error', name, message: `ENS lookup failed: ${msg(e)}` } as Step;
  }
  const records = buildRecords(
    {
      handle,
      owner,
      baseUrl: deps.baseUrl,
      addresses: { ethereum: owner, base: vault, robinhood: vault, arbitrum: vault },
    },
    parent,
  );
  const live = isLive('ENS_REGISTER_LIVE', env);
  if (live) {
    const hit = deps.ensLimiter.reserve(owner, (deps.now ?? Date.now)());
    if (hit)
      return {
        status: 'skipped',
        name,
        message:
          hit === 'owner'
            ? 'one ENS registration per owner per day'
            : 'daily ENS registration budget used up',
      } as Step;
  }
  try {
    const tx = await registerAgent(
      { handle, owner, records, dryRun: !live },
      { ...deps.ens, env, client },
    );
    if (!tx.live || !tx.txHash)
      return { status: 'dry-run', name, message: 'ENS_REGISTER_LIVE is off', records } as Step;
    rememberName(owner, name);
    return {
      status: 'sent',
      name,
      txHash: tx.txHash,
      txUrl: `https://etherscan.io/tx/${tx.txHash}`,
      ensUrl: `https://app.ens.domains/${name}`,
    } as Step;
  } catch (e) {
    if (live) deps.ensLimiter.release(owner, (deps.now ?? Date.now)());
    if (e instanceof EnsError && e.code === 'name_taken')
      return { status: 'skipped', name, message: e.message } as Step;
    return { status: 'error', name, message: msg(e) } as Step;
  }
}

async function fundStep(
  owner: Address,
  vault: Address,
  req: FundReq,
  vaultReady: boolean,
  deps: BuyDeps,
): Promise<Step> {
  const { address: token, decimals } = cashToken(req.chain);
  const need = BigInt(Math.round(req.notionalUsd * 10 ** decimals));
  let have: bigint;
  try {
    have = await deps.rpc.read<bigint>(req.chain, {
      address: token,
      abi: PERMIT_ABI,
      functionName: 'balanceOf',
      args: [vault],
    });
  } catch (e) {
    return { status: 'error', amount: '0', message: `could not read vault cash: ${msg(e)}` };
  }
  const shortfall = need > have ? need - have : 0n;
  if (shortfall === 0n)
    return { status: 'skipped', amount: '0', message: 'vault already holds the cash' };
  const a = req.authorization;
  const p = req.permit;
  if (!a && !p)
    return {
      status: 'error',
      amount: String(shortfall),
      message: `vault holds ${have} of ${need} cash units; sign a USDC transfer to fund it`,
    };
  const agent = readKey(deps.env.AGENT_PRIVATE_KEY);
  const off = !isLive('EXECUTE_LIVE', deps.env) || !agent.key || !vaultReady;
  const offMsg = !vaultReady
    ? 'vault not deployed yet: funding not sent'
    : 'EXECUTE_LIVE is off (or no AGENT_PRIVATE_KEY): funding not sent';
  if (a) {
    // The signed transfer moves exactly `value` (checked ≥ shortfall) straight into the vault.
    const tx = {
      to: token,
      data: transferWithAuthorizationCalldata(a),
      call: 'transferWithAuthorization',
    };
    if (off) return { status: 'dry-run', amount: a.value, message: offMsg, plan: [tx] };
    try {
      const txHash = await deps.rpc.send(req.chain, agent.key!, tx);
      return { status: 'sent', amount: a.value, txHash, txUrl: txUrl(req.chain, txHash) };
    } catch (e) {
      return { status: 'error', amount: a.value, message: `funding failed: ${msg(e)}` };
    }
  }
  if (BigInt(p!.value) < shortfall)
    return {
      status: 'error',
      amount: String(shortfall),
      message: `permit value ${p!.value} < shortfall ${shortfall}`,
    };
  const plan = [
    { to: token, data: permitCalldata(p!), call: 'permit' },
    { to: token, data: transferFromCalldata(owner, vault, shortfall), call: 'transferFrom' },
  ];
  if (off) return { status: 'dry-run', amount: String(shortfall), message: offMsg, plan };
  try {
    // A permit nonce is single-use: skip it when an earlier permit already left enough allowance.
    const allowance = await deps.rpc.read<bigint>(req.chain, {
      address: token,
      abi: PERMIT_ABI,
      functionName: 'allowance',
      args: [owner, agent.address],
    });
    if (allowance < shortfall) await deps.rpc.send(req.chain, agent.key!, plan[0]!);
    const txHash = await deps.rpc.send(req.chain, agent.key!, plan[1]!);
    return { status: 'sent', amount: String(shortfall), txHash, txUrl: txUrl(req.chain, txHash) };
  } catch (e) {
    return { status: 'error', amount: String(shortfall), message: `funding failed: ${msg(e)}` };
  }
}

async function tradeStep(
  owner: Address,
  vault: Address,
  req: BuyRequest,
  vaultReady: boolean,
  pipeline: PipelineResponse,
  row: RankedRow,
  deps: BuyDeps,
): Promise<ExecuteResult | Step> {
  // The preflight already decided `execute` on a live row; the executor re-quotes for the vault.
  if (!vaultReady) return { status: 'skipped', message: 'vault not deployed yet' };
  return deps.execute({
    owner,
    vault,
    chain: req.chain,
    venue: row.venue,
    asset: pipeline.asset,
    side: req.side,
    notionalUsd: req.notionalUsd,
    pipeline,
    // Web never sends dryRun: the server's EXECUTE_LIVE switch decides; an explicit true still simulates.
    dryRun: req.dryRun ?? !isLive('EXECUTE_LIVE', deps.env),
  });
}

/** Why the preflight says no trade, in plain words; null = go. */
function noTradeReason(p: PipelineResponse, row: RankedRow | undefined, chain: BuyChainKey) {
  if (p.decision !== 'execute') {
    const closed = p.reasons.some((r) => /MARKET_CLOSED|market closed/i.test(r));
    return closed ? 'market closed' : `decision: ${p.decision}`;
  }
  return row ? null : `no live quote on ${chain}`;
}

/** ~0 native balance: below this the agent cannot submit transferWithAuthorization (≈ a few txs on an L2). */
const MIN_AGENT_GAS_WEI = 10n ** 12n;

/** EIP-3009 checks (all 400, nothing sent): recipient, validity window, nonce unused. */
async function checkAuthorization(a: Authorization, vault: Address, req: FundReq, deps: BuyDeps) {
  const nowSec = BigInt(Math.floor((deps.now ?? Date.now)() / 1000));
  if (getAddress(a.to) !== getAddress(vault))
    throw new BuyError('wrong_recipient', `the transfer must go to your vault ${vault}`, 400);
  if (BigInt(a.validBefore) <= nowSec + 60n || BigInt(a.validAfter) > nowSec)
    throw new BuyError(
      'authorization_expired',
      'the transfer authorization is expired or not yet valid; sign again',
      400,
    );
  let used: boolean;
  try {
    used = await deps.rpc.read<boolean>(req.chain, {
      address: cashToken(req.chain).address,
      abi: EIP3009_ABI,
      functionName: 'authorizationState',
      args: [a.from, a.nonce],
    });
  } catch (e) {
    throw new BuyError(
      'funds_unreadable',
      `could not read the authorization state: ${msg(e)}`,
      503,
    );
  }
  if (used)
    throw new BuyError(
      'authorization_used',
      'this transfer authorization was already used; sign again',
      400,
    );
  // The agent pays the submit gas on req.chain: refuse before createVault/ENS when it has ~none.
  const agent = readKey(deps.env.AGENT_PRIVATE_KEY);
  if (isLive('EXECUTE_LIVE', deps.env) && agent.address) {
    const gas = await deps.rpc.getBalance(req.chain, agent.address).catch(() => null);
    if (gas !== null && gas < MIN_AGENT_GAS_WEI)
      throw new BuyError(
        'agent_no_gas',
        `the Phlux agent has no gas on ${req.chain}; try again later. Nothing was moved.`,
        503,
      );
  }
}

/**
 * Funds check before any admin/agent gas is spent. Authorization: valid (see above), value ≥ shortfall
 * and wallet ≥ value. Permit: wallet + vault must cover the notional and the permit the shortfall.
 * OwnerAuth alone: the vault must hold it.
 */
async function checkFunds(owner: Address, vault: Address, req: FundReq, deps: BuyDeps) {
  const a = req.authorization;
  if (a) await checkAuthorization(a, vault, req, deps);
  const pays = !!(a ?? req.permit);
  const { address: token, decimals } = cashToken(req.chain);
  const need = BigInt(Math.round(req.notionalUsd * 10 ** decimals));
  const bal = (who: Address) =>
    deps.rpc.read<bigint>(req.chain, {
      address: token,
      abi: PERMIT_ABI,
      functionName: 'balanceOf',
      args: [who],
    });
  let inVault: bigint;
  let inWallet: bigint;
  try {
    [inVault, inWallet] = await Promise.all([bal(vault), pays ? bal(owner) : 0n]);
  } catch (e) {
    throw new BuyError('funds_unreadable', `could not read USDC balances: ${msg(e)}`, 503);
  }
  const usd = (n: bigint) => (Number(n) / 10 ** decimals).toFixed(2);
  if (inVault + inWallet < need)
    throw new BuyError(
      'insufficient_funds',
      pays
        ? `not enough USDC: wallet $${usd(inWallet)} + vault $${usd(inVault)} < $${usd(need)}. Nothing was moved.`
        : `vault holds $${usd(inVault)} of $${usd(need)}: sign a USDC permit to fund it. Nothing was moved.`,
      400,
    );
  const shortfall = need > inVault ? need - inVault : 0n;
  if (a) {
    const value = BigInt(a.value);
    if (value < shortfall)
      throw new BuyError(
        'authorization_too_small',
        `the transfer covers $${usd(value)}, the vault needs $${usd(shortfall)}. Nothing was moved.`,
        400,
      );
    if (shortfall > 0n && inWallet < value)
      throw new BuyError(
        'insufficient_funds',
        `not enough USDC: wallet $${usd(inWallet)} < transfer $${usd(value)}. Nothing was moved.`,
        400,
      );
    return;
  }
  if (req.permit && BigInt(req.permit.value) < shortfall)
    throw new BuyError(
      'permit_too_small',
      `permit covers $${usd(BigInt(req.permit.value))}, the vault needs $${usd(shortfall)}. Nothing was moved.`,
      400,
    );
}

/**
 * Preflight (policy decision + funds check), then vault → ENS → fund → trade for an authenticated
 * owner. Nothing is sent unless the decision is `execute`. Stops at the first hard failure (ENS is never hard).
 */
export async function oneClickBuy(
  owner: Address,
  req: BuyRequest,
  deps: BuyDeps,
): Promise<BuyResult> {
  const vault = await deps.vaultOf(owner);
  if (!vault) throw new BuyError('no_vault', 'could not predict the vault (factory not set)', 503);
  const skipped = (message: string): Step => ({ status: 'skipped', message });
  const out: BuyResult = {
    owner,
    vault: getAddress(vault),
    chain: req.chain,
    steps: {
      vault: skipped(''),
      ens: skipped('not reached'),
      fund: skipped('not reached'),
      trade: skipped('not reached'),
    },
    decision: null,
    reasons: [],
  };
  const stop = (step: string, s: Step) => {
    out.reasons = [`stopped at ${step}: ${s.message ?? s.status}`, ...out.reasons];
    return out;
  };

  // 1. Preflight: decide before moving money. Not `execute` (or no live row) → nothing is sent.
  const pipeline = await quotePipeline(
    { asset: req.asset, side: req.side, notionalUsd: req.notionalUsd, vault },
    deps.pipeline,
  );
  out.decision = pipeline.decision;
  out.reasons = pipeline.reasons;
  const row =
    pipeline.source === 'live' ? pipeline.ranked.find((r) => r.chain === req.chain) : undefined;
  const why = noTradeReason(pipeline, row, req.chain);
  if (why || !row) {
    const s = skipped(`${why}: nothing was moved`);
    out.steps = { vault: s, ens: s, fund: s, trade: s };
    return out;
  }
  const funding: ChainKey = req.fundingChain ?? req.chain;
  const cross = funding !== req.chain;
  const fundReq: FundReq = { ...req, chain: funding };
  if (cross) await checkCrossChain(vault, funding, req, deps);
  // 2. Funds: throws 400 before createVault/ENS when the owner can't pay.
  await checkFunds(owner, vault, fundReq, deps);

  out.steps.vault = await vaultStep(owner, vault, req.chain, deps);
  if (out.steps.vault.status === 'error') return stop('vault', out.steps.vault);
  const vaultReady = ['done', 'sent'].includes(out.steps.vault.status);
  let fundVaultReady = vaultReady;
  if (cross) {
    out.fundingChain = funding as FundingChainKey;
    out.steps.fundingVault = await vaultStep(owner, vault, funding, deps, false);
    if (out.steps.fundingVault.status === 'error')
      return stop('funding vault', out.steps.fundingVault);
    fundVaultReady = ['done', 'sent'].includes(out.steps.fundingVault.status);
  }

  out.steps.ens = await ensStep(owner, vault, req.handle, deps);

  out.steps.fund = await fundStep(owner, vault, fundReq, fundVaultReady, deps);
  if (out.steps.fund.status === 'error') return stop('fund', out.steps.fund);

  if (!cross) {
    out.steps.trade = await tradeStep(owner, vault, req, vaultReady, pipeline, row, deps);
    return out;
  }
  return bridgeAndBuy(out, owner, vault, funding, req, vaultReady, pipeline, row, deps);
}

/** Cross-chain funding preconditions: an authorization, and no vault creation on Arbitrum. */
async function checkCrossChain(vault: Address, funding: ChainKey, req: BuyRequest, deps: BuyDeps) {
  if (!req.authorization)
    throw new BuyError(
      'cross_chain_needs_authorization',
      'paying from another chain needs a signed USDC transfer (EIP-3009)',
      400,
    );
  if (!deps.bridge)
    throw new BuyError('bridge_unavailable', 'cross-chain funding is not configured', 503);
  // Vault creation on Arbitrum isn't funded (admin gas): pay from Arbitrum only into an existing vault.
  if (funding === 'arbitrum') {
    const code = await deps.rpc.getCode(funding, vault).catch(() => undefined);
    if (!code || code === '0x')
      throw new BuyError(
        'no_vault_on_funding_chain',
        'your vault does not exist on Arbitrum yet; pay from Base or Robinhood Chain. Nothing was moved.',
        400,
      );
  }
}

const usd2 = (n: number) => Math.floor(n * 100) / 100;

/** Bridge the funded cash to `req.chain`, wait briefly for it, then buy (or hand over to the scheduler). */
async function bridgeAndBuy(
  out: BuyResult,
  owner: Address,
  vault: Address,
  funding: ChainKey,
  req: BuyRequest,
  vaultReady: boolean,
  pipeline: PipelineResponse,
  row: RankedRow,
  deps: BuyDeps,
): Promise<BuyResult> {
  const to = getChain(req.chain);
  const fromCash = cashToken(funding);
  const amount = BigInt(Math.round(req.notionalUsd * 10 ** fromCash.decimals));
  const funded = ['sent', 'skipped'].includes(out.steps.fund.status);
  const live = isLive('EXECUTE_LIVE', deps.env) && funded && vaultReady;
  const br = await deps.bridge!({ vault, from: funding, to: req.chain, amount, live });
  out.steps.bridge = {
    status: br.status === 'sent' ? 'sent' : br.status === 'dry_run' ? 'dry-run' : 'error',
    from: funding,
    to: req.chain,
    amount: amount.toString(),
    message:
      br.status === 'failed'
        ? `bridge failed: ${br.error ?? 'unknown'}; your cash stays in your vault on ${getChain(funding).name}`
        : `bridge $${req.notionalUsd} ${getChain(funding).name} → ${to.name} (LI.FI)`,
    ...(br.txHash ? { txHash: br.txHash, txUrl: txUrl(funding, br.txHash) } : {}),
  };
  if (br.status === 'failed') return failed(out, 'bridge', out.steps.bridge);
  if (br.status !== 'sent') {
    out.steps.trade = { status: 'skipped', message: 'bridge not sent (plan only)' };
    return out;
  }
  // Wait for the cash on the buy chain (Across usually lands in seconds).
  const toCash = cashToken(req.chain);
  const expectUsd = usd2(req.notionalUsd * 0.99);
  // Short: the request also waits on vault creation and ENS; the scheduler finishes slower bridges.
  const wait = deps.bridgeWaitMs ?? 10_000;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let arrivedUsd = 0;
  for (let waited = 0; ; waited += 3_000) {
    const have = await deps.rpc
      .read<bigint>(req.chain, {
        address: toCash.address,
        abi: PERMIT_ABI,
        functionName: 'balanceOf',
        args: [vault],
      })
      .catch(() => 0n);
    arrivedUsd = Number(have) / 10 ** toCash.decimals;
    if (arrivedUsd >= expectUsd * 0.95 || waited >= wait) break;
    await sleep(3_000);
  }
  if (arrivedUsd >= expectUsd * 0.95) {
    const notionalUsd = usd2(Math.min(req.notionalUsd, arrivedUsd));
    out.steps.trade = await tradeStep(
      owner,
      vault,
      { ...req, notionalUsd },
      vaultReady,
      pipeline,
      row,
      deps,
    );
    return out;
  }
  // Not there yet: the next scheduler run (every 15 min) buys once ≥ 95% has landed.
  const token = tokensFor(pipeline.asset, req.chain).find(
    (t) => t.symbol === row.token && t.issuer === row.issuer,
  );
  const message = `$${req.notionalUsd} is on its way to your vault on ${to.name}; the agent buys as soon as it lands`;
  const now = new Date((deps.now ?? Date.now)());
  const rec: VaultDecisionRecord = {
    v: 1,
    agent: deps.pipeline.agentName ?? 'phluxtrade.eth',
    ts: now.toISOString(),
    intent: `buy $${req.notionalUsd} ${pipeline.asset} (bridging ${funding} → ${req.chain})`,
    reference: { src: 'none', px: 0, marketOpen: null },
    quotes: [],
    decision: 'execute',
    chain: req.chain,
    reasoning: `pending: ${message}`,
    txHashes: br.txHash ? [br.txHash] : [],
    vault,
    owner,
    scheduler: {
      action: 'pending',
      live: true,
      asset: pipeline.asset,
      chain: req.chain,
      ...(token ? { token: token.address as Address } : {}),
      cashUsd: expectUsd,
      ref: `${vault.slice(0, 10)}-${pipeline.asset}-${now.getTime()}`,
    },
  };
  await deps.publishPending?.(rec).catch(() => undefined);
  out.status = 'bridging';
  out.steps.trade = { status: 'skipped', message };
  return out;
}

const failed = (out: BuyResult, step: string, s: Step) => {
  out.reasons = [`stopped at ${step}: ${s.message ?? s.status}`, ...out.reasons];
  out.steps.trade = { status: 'skipped', message: 'not reached' };
  return out;
};
