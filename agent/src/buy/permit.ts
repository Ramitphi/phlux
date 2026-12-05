// EIP-2612 permit for the vault's cash token (Base USDC = FiatTokenV2_2). The owner signs it once in
// the browser; the agent verifies it off-chain here, then submits permit + transferFrom (fund step).
import {
  encodeFunctionData,
  getAddress,
  parseAbi,
  parseSignature,
  serializeSignature,
  verifyTypedData,
  type Address,
  type Hex,
} from 'viem';
import { getChain, type ChainKey } from '@phlux/config';
import type { BuyChain } from './chain';

/**
 * The web's permit (web PR #60): `signature` (65-byte hex) or split `v, r, s`. `token` and `nonce` are
 * optional; when present they must match the chain's cash token and the on-chain `nonces(owner)`.
 */
export interface Permit {
  token?: Address;
  owner: Address;
  spender: Address;
  /** Base units of the cash token, decimal string. */
  value: string;
  nonce?: string;
  /** Unix seconds, decimal string. */
  deadline: string;
  signature?: Hex;
  v?: number;
  r?: Hex;
  s?: Hex;
}

/** The 65-byte signature, from `signature` or `v, r, s`. */
export function permitSignature(p: Permit): Hex {
  if (p.signature) return p.signature;
  if (p.v === undefined || !p.r || !p.s)
    throw new PermitError('bad_signature', 'permit needs signature or v, r, s');
  return serializeSignature({ r: p.r, s: p.s, v: BigInt(p.v) });
}

export const PERMIT_ABI = parseAbi([
  'function name() view returns (string)',
  'function version() view returns (string)',
  'function nonces(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function balanceOf(address owner) view returns (uint256)',
  'function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function transferFrom(address from, address to, uint256 value) returns (bool)',
]);

const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

export class PermitError extends Error {
  constructor(
    readonly code:
      | 'no_permit_token'
      | 'wrong_token'
      | 'wrong_spender'
      | 'expired'
      | 'nonce_mismatch'
      | 'bad_signature'
      | 'rpc',
    message: string,
  ) {
    super(message);
  }
}

/** The cash token's EIP-712 domain name/version, read from the contract once per chain. */
const domains = new Map<string, Promise<{ name: string; version: string }>>();

export function cashToken(chain: ChainKey): { address: Address; decimals: number } {
  const cash = getChain(chain).cash;
  if (!cash?.address.startsWith('0x'))
    throw new PermitError('no_permit_token', `no EVM cash token on ${chain}`);
  return { address: cash.address as Address, decimals: cash.decimals };
}

export async function permitDomain(chain: ChainKey, rpc: BuyChain) {
  const token = cashToken(chain).address;
  const key = `${chain}:${token.toLowerCase()}`;
  let d = domains.get(key);
  if (!d) {
    d = Promise.all([
      rpc.read<string>(chain, { address: token, abi: PERMIT_ABI, functionName: 'name' }),
      rpc.read<string>(chain, { address: token, abi: PERMIT_ABI, functionName: 'version' }),
    ]).then(([name, version]) => ({ name, version }));
    d.catch(() => domains.delete(key)); // do not cache failures
    domains.set(key, d);
  }
  const { name, version } = await d.catch((e: unknown) => {
    throw new PermitError('no_permit_token', `cash token on ${chain} has no permit domain: ${e}`);
  });
  return { name, version, chainId: getChain(chain).chainId!, verifyingContract: token };
}

/** Checks spender, deadline and the EIP-712 signature (against the current on-chain nonce). Returns the owner. */
export async function verifyPermit(
  p: Permit,
  opts: { chain: ChainKey; agent: Address; rpc: BuyChain; nowSec: number },
): Promise<Address> {
  const token = cashToken(opts.chain).address;
  if (p.token && getAddress(p.token) !== getAddress(token))
    throw new PermitError('wrong_token', `permit token must be ${token} on ${opts.chain}`);
  if (getAddress(p.spender) !== getAddress(opts.agent))
    throw new PermitError('wrong_spender', `permit spender must be the Phlux agent ${opts.agent}`);
  if (BigInt(p.deadline) <= BigInt(opts.nowSec))
    throw new PermitError('expired', 'permit deadline has passed');
  const domain = await permitDomain(opts.chain, opts.rpc);
  const nonce = await opts.rpc
    .read<bigint>(opts.chain, {
      address: domain.verifyingContract,
      abi: PERMIT_ABI,
      functionName: 'nonces',
      args: [p.owner],
    })
    .catch((e: unknown) => {
      throw new PermitError('rpc', `could not read the permit nonce: ${e}`);
    });
  if (p.nonce !== undefined && BigInt(p.nonce) !== nonce)
    throw new PermitError('nonce_mismatch', `permit nonce ${p.nonce} != current nonce ${nonce}`);
  const ok = await verifyTypedData({
    address: p.owner,
    domain,
    types: PERMIT_TYPES,
    primaryType: 'Permit',
    message: {
      owner: p.owner,
      spender: p.spender,
      value: BigInt(p.value),
      nonce,
      deadline: BigInt(p.deadline),
    },
    signature: permitSignature(p),
  }).catch(() => false);
  if (!ok) throw new PermitError('bad_signature', 'permit signature does not recover to owner');
  return getAddress(p.owner);
}

/** USDC.permit takes v/r/s: split the 65-byte signature. */
export function permitCalldata(p: Permit): Hex {
  const { r, s, v, yParity } = parseSignature(permitSignature(p));
  const vv = v !== undefined ? Number(v) : yParity + 27;
  return encodeFunctionData({
    abi: PERMIT_ABI,
    functionName: 'permit',
    args: [p.owner, p.spender, BigInt(p.value), BigInt(p.deadline), vv, r, s],
  });
}

export const transferFromCalldata = (from: Address, to: Address, value: bigint): Hex =>
  encodeFunctionData({ abi: PERMIT_ABI, functionName: 'transferFrom', args: [from, to, value] });

/** Test hook: forget cached domains. */
export const clearPermitDomains = () => domains.clear();
