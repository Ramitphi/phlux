// The fund-manager agent's own ENS records, on the PARENT name (phluxtrade.eth) (WP-54).
// One Phlux agent trades every vault; each `<handle>.<parent>` names a vault (records.ts).
// Keys: ENSIP-26 agent-context / agent-endpoint[*] (https://docs.ens.domains/ensip/26), ENSIP-5
// url/description, phlux.hedera.account / phlux.hcs.topic, and the ETH address (coin 60, ENSIP-9).
// Only these keys are written: the parent's `phlux.agent.<owner>` reverse records are never touched.
import { encodeFunctionData, type Address, type Hex } from 'viem';
import { normalize } from 'viem/ens';
import { ASSETS, CHAINS, VAULT_CHAINS, type VenueKind } from '@phlux/config';
import { isLive } from '../live';
import {
  EnsError,
  RESOLVER_ABI,
  ROLE_SET_ADDRESS,
  ROLE_SET_TEXT,
  TEXT_KEYS,
  encodeRecordCalls,
  ensParent,
  mainnetClient,
  publicWebUrl,
  walletFromEnv,
  type AgentRecords,
  type EnsDeps,
} from './index';

/** Venues with a live adapter in agent/src/venues. */
export const MANAGER_VENUES: readonly VenueKind[] = ['uniswap', 'sodax'];

export const MANAGER_DESCRIPTION =
  'Phlux fund-manager agent: trades every Phlux vault within its on-chain policy';

/** Every key the manager route may write on the parent; tests assert nothing else is written. */
export const MANAGER_TEXT_KEYS = [
  TEXT_KEYS.context,
  TEXT_KEYS.endpointWeb,
  TEXT_KEYS.endpointA2a,
  TEXT_KEYS.url,
  TEXT_KEYS.description,
  TEXT_KEYS.hederaAccount,
  TEXT_KEYS.hcsTopic,
] as const;

export interface ManagerProfile {
  parent: string;
  /** The agent's EVM address (AGENT_PRIVATE_KEY): ETH address record. */
  agent: Address;
  baseUrl: string;
  webUrl?: string;
  hederaAccountId?: string;
  hcsTopicId?: string;
}

export function buildManagerRecords(p: ManagerProfile): AgentRecords {
  const parent = normalize(p.parent);
  const base = p.baseUrl.replace(/\/+$/, '');
  const chains = (['hedera', ...VAULT_CHAINS] as const).map((k) => CHAINS[k].name);
  const context = {
    name: parent,
    role: 'fund manager',
    does: 'Quotes every venue, ranks by effective price vs a Chainlink/Pyth reference, and trades each user vault within that vault’s on-chain policy. Logs every decision to Hedera HCS.',
    chains,
    venues: MANAGER_VENUES,
    assets: [...new Set(ASSETS.map((a) => a.symbol))],
    policy:
      'Per-vault PhluxVault policy, enforced on-chain: max trade size, daily cap, daily bridge cap, allowed assets/issuers, max slippage. The agent can only trade; only the owner can withdraw.',
    vaults: `<handle>.${parent}`,
    payments: 'x402',
  };
  const texts: Record<string, string> = {
    [TEXT_KEYS.context]: JSON.stringify(context),
    [TEXT_KEYS.endpointWeb]: `${base}/v1`,
    [TEXT_KEYS.endpointA2a]: `${base}/.well-known/agent.json`,
    [TEXT_KEYS.url]: (p.webUrl ?? publicWebUrl()).replace(/\/+$/, ''),
    [TEXT_KEYS.description]: MANAGER_DESCRIPTION,
  };
  if (p.hederaAccountId) texts[TEXT_KEYS.hederaAccount] = p.hederaAccountId;
  if (p.hcsTopicId) texts[TEXT_KEYS.hcsTopic] = p.hcsTopicId;
  return { addresses: { ethereum: p.agent }, texts };
}

export interface ManagerWriteResult {
  name: string;
  resolver: Address;
  to: Address;
  data: Hex;
  calls: number;
  live: boolean;
  signer?: Address;
  txHash?: Hex;
  etherscan?: string;
}

/** One resolver multicall on the parent. Dry run unless `live` AND ENS_REGISTER_LIVE != "false". */
export async function writeManagerRecords(
  records: AgentRecords,
  opts: EnsDeps & { live?: boolean } = {},
): Promise<ManagerWriteResult> {
  const env = opts.env ?? process.env;
  const client = opts.client ?? mainnetClient(env);
  const name = normalize(ensParent(env));
  const resolver =
    (env.ENS_RESOLVER?.trim() as Address | undefined) || (await client.getEnsResolver({ name }));
  const calls = encodeRecordCalls(name, records);
  const data = encodeFunctionData({ abi: RESOLVER_ABI, functionName: 'multicall', args: [calls] });
  const result: ManagerWriteResult = {
    name,
    resolver,
    to: resolver,
    data,
    calls: calls.length,
    live: false,
  };
  if (!opts.live) return result;
  if (!isLive('ENS_REGISTER_LIVE', env))
    throw new EnsError('live_disabled', 'ENS_REGISTER_LIVE=false: refusing to broadcast');
  const wallet = opts.wallet ?? walletFromEnv(env);
  const signer = wallet.account.address;
  const allowed = await client.readContract({
    address: resolver,
    abi: RESOLVER_ABI,
    functionName: 'hasRootRoles',
    args: [ROLE_SET_ADDRESS | ROLE_SET_TEXT, signer],
  });
  if (!allowed)
    throw new EnsError('signer_not_authorized', `${signer} lacks setter roles on ${resolver}`);
  const txHash = await wallet.sendTransaction({ to: resolver, data });
  return { ...result, live: true, signer, txHash, etherscan: `https://etherscan.io/tx/${txHash}` };
}
