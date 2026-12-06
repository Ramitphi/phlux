// GET /v1/buy/status: which keys and gates are set, and the keys' gas balances. Never returns key material.
import { formatEther, getAddress, parseAbi, type Address } from 'viem';
import type { BuyChain } from './chain';
import { readKey } from './keys';
import { isLive } from '../live';

type Env = Record<string, string | undefined>;
const ADMIN_ABI = parseAbi(['function admin() view returns (address)']);

export interface BuyStatus {
  agent: Address | null;
  agentError?: 'invalid_key';
  factoryAdmin: {
    configured: boolean;
    address: Address | null;
    matchesFactory: boolean;
    error?: 'invalid_key';
    factoryAdmin?: Address | null;
  };
  live: { vaults: boolean; ens: boolean; execute: boolean };
  /** Accepted funding signatures, preferred first (WP-52). */
  funding: readonly ['eip3009', 'permit'];
  balances: {
    adminBaseEth: string | null;
    agentBaseEth: string | null;
    agentEthereumEth: string | null;
    /** Gas for EIP-3009 funding on Robinhood (WP-52). */
    agentRobinhoodEth: string | null;
  };
}

export async function buyStatus(
  env: Env,
  rpc: BuyChain,
  factory: Address | undefined,
): Promise<BuyStatus> {
  const agent = readKey(env.AGENT_PRIVATE_KEY);
  const admin = readKey(env.FACTORY_ADMIN_PRIVATE_KEY);
  const eth = (chain: 'base' | 'ethereum' | 'robinhood', a: Address | null) =>
    a ? rpc.getBalance(chain, a).then(formatEther, () => null) : Promise.resolve(null);
  const [onchainAdmin, adminBaseEth, agentBaseEth, agentEthereumEth, agentRobinhoodEth] =
    await Promise.all([
      factory
        ? rpc
            .read<Address>('base', { address: factory, abi: ADMIN_ABI, functionName: 'admin' })
            .then(getAddress, () => null)
        : Promise.resolve(null),
      eth('base', admin.address),
      eth('base', agent.address),
      eth('ethereum', agent.address),
      eth('robinhood', agent.address),
    ]);
  return {
    agent: agent.address,
    ...(agent.configured && !agent.address ? { agentError: 'invalid_key' as const } : {}),
    factoryAdmin: {
      configured: admin.configured,
      address: admin.address,
      matchesFactory: !!admin.address && !!onchainAdmin && admin.address === onchainAdmin,
      ...(admin.configured && !admin.address ? { error: 'invalid_key' as const } : {}),
      factoryAdmin: onchainAdmin,
    },
    live: {
      vaults: isLive('VAULTS_LIVE', env),
      ens: isLive('ENS_REGISTER_LIVE', env),
      execute: isLive('EXECUTE_LIVE', env),
    },
    funding: ['eip3009', 'permit'] as const,
    balances: { adminBaseEth, agentBaseEth, agentEthereumEth, agentRobinhoodEth },
  };
}
