import { vi } from 'vitest';
import type { Address, Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { NonceStore } from '../../src/accounts';
import type { Authorization, BuyDeps, Permit } from '../../src/buy';
import type { BuyChain } from '../../src/buy/chain';
import { RegistrationLimiter } from '../../src/ens/limits';
import { NOW, VAULT, FACTORY, pipelineDeps } from '../accounts/helpers';

export { NOW, VAULT, FACTORY };
export const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as Address;
export const RESOLVER = '0x5555555555555555555555555555555555555555' as Address;
export const AGENT_KEY = generatePrivateKey();
export const AGENT = privateKeyToAccount(AGENT_KEY).address;
export const ADMIN_KEY = generatePrivateKey();
export const ADMIN = privateKeyToAccount(ADMIN_KEY).address;
export const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;

export async function signPermit(
  key: Hex = generatePrivateKey(),
  over: Partial<{ spender: Address; value: bigint; deadline: bigint; nonce: bigint }> = {},
): Promise<Permit> {
  const acct = privateKeyToAccount(key);
  const msg = {
    owner: acct.address,
    spender: over.spender ?? AGENT,
    value: over.value ?? 100_000_000n,
    nonce: over.nonce ?? 0n,
    deadline: over.deadline ?? BigInt(Math.floor(NOW / 1000) + 3600),
  };
  const sig = await acct.signTypedData({
    domain: { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: USDC },
    types: {
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType: 'Permit',
    message: msg,
  });
  return {
    token: USDC,
    owner: msg.owner,
    spender: msg.spender,
    value: String(msg.value),
    nonce: String(msg.nonce),
    deadline: String(msg.deadline),
    signature: sig,
  };
}

export async function signAuthorization(
  key: Hex = generatePrivateKey(),
  over: Partial<{
    to: Address;
    value: bigint;
    validAfter: bigint;
    validBefore: bigint;
    nonce: Hex;
  }> = {},
  domain: { name: string; version: string; chainId: number; verifyingContract: Address } = {
    name: 'USD Coin',
    version: '2',
    chainId: 8453,
    verifyingContract: USDC,
  },
): Promise<Authorization> {
  const acct = privateKeyToAccount(key);
  const msg = {
    from: acct.address,
    to: over.to ?? VAULT,
    value: over.value ?? 50_000_000n,
    validAfter: over.validAfter ?? 0n,
    validBefore: over.validBefore ?? BigInt(Math.floor(NOW / 1000) + 3600),
    nonce: over.nonce ?? hash(7),
  };
  const signature = await acct.signTypedData({
    domain,
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'TransferWithAuthorization',
    message: msg,
  });
  return {
    chainId: domain.chainId,
    token: domain.verifyingContract,
    from: msg.from,
    to: msg.to,
    value: String(msg.value),
    validAfter: String(msg.validAfter),
    validBefore: String(msg.validBefore),
    nonce: msg.nonce,
    signature,
  };
}

export interface RpcState {
  deployed: boolean;
  cash: bigint;
  /** The owner's wallet USDC (any non-vault address). Default 1000 USDC. */
  ownerCash: bigint;
  allowance: bigint;
  /** EIP-3009 authorizationState(from, nonce). */
  authUsed?: boolean;
  sendFails?: string;
  /** Native gas balance of every address (wei). Default 0.01 ETH. */
  gas?: bigint;
}

export function mockRpc(state: Partial<RpcState> = {}) {
  const s: RpcState = { deployed: false, cash: 0n, ownerCash: 10n ** 9n, allowance: 0n, ...state };
  let n = 0;
  const send = vi.fn(async (_c: string, _k: Hex, tx: { to: Address; data: Hex }) => {
    if (s.sendFails && tx.data.startsWith(s.sendFails)) throw new Error('reverted');
    return hash(++n);
  });
  const rpc: BuyChain = {
    getCode: async (_c, a) => (s.deployed && a === VAULT ? '0x6080' : undefined),
    read: vi.fn(async (_c: string, call: { functionName: string; args?: unknown[] }) => {
      switch (call.functionName) {
        case 'name':
          return 'USD Coin';
        case 'version':
          return '2';
        case 'nonces':
          return 0n;
        case 'balanceOf':
          return call.args?.[0] === VAULT ? s.cash : s.ownerCash;
        case 'allowance':
          return s.allowance;
        case 'authorizationState':
          return !!s.authUsed;
        case 'admin':
          return ADMIN;
      }
      throw new Error(`no mock for ${call.functionName}`);
    }) as BuyChain['read'],
    getBalance: vi.fn(async () => s.gas ?? 10n ** 16n) as BuyChain['getBalance'],
    send: send as BuyChain['send'],
  };
  return { rpc, send, state: s };
}

export function ensClient(owner: string | null = null) {
  return {
    getEnsText: vi.fn(async () => owner),
    getEnsAddress: vi.fn(async () => null),
    getEnsResolver: vi.fn(async () => RESOLVER),
    readContract: vi.fn(async () => true),
  };
}

export const LIVE_OFF = { VAULTS_LIVE: 'false', ENS_REGISTER_LIVE: 'false', EXECUTE_LIVE: 'false' };

export function buyDeps(over: Partial<BuyDeps> & { rpc?: BuyChain } = {}) {
  const execute = vi.fn(async () => ({ status: 'dry_run' }));
  const ensSend = vi.fn(async () => hash(999));
  // Live switches default ON in production (WP-45); tests start from all-off and opt in.
  const env = { ...LIVE_OFF, AGENT_PRIVATE_KEY: AGENT_KEY, ...over.env };
  const deps: BuyDeps = {
    rpc: mockRpc().rpc,
    vault: { factory: FACTORY, agent: AGENT },
    vaultOf: async () => VAULT,
    ens: {
      env,
      client: ensClient(),
      wallet: { account: { address: AGENT }, sendTransaction: ensSend },
    },
    findName: async () => null,
    ensLimiter: new RegistrationLimiter(10),
    vaultLimiter: new RegistrationLimiter(20),
    nonces: new NonceStore(),
    pipeline: pipelineDeps(),
    execute,
    baseUrl: 'https://api.test',
    now: () => NOW,
    ...over,
    env,
  };
  return { deps, execute, ensSend };
}
