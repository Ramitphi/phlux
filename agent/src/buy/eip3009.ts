// EIP-3009 transferWithAuthorization for the chain's cash token (Base/Arbitrum USDC, Robinhood USDG;
// domains in ./domains.ts). The owner signs
// "transfer `value` from me TO my vault"; the agent only submits it, so it never holds an allowance.
// Spec: https://eips.ethereum.org/EIPS/eip-3009 · FiatTokenV2_2 implements it (verified on Base).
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
import type { ChainKey } from '@phlux/config';
import { cashDomain } from './domains';

/** POST /v1/buy `authorization` (the web, WP-53, codes against this shape). */
export interface Authorization {
  /** Optional; when present it must be `req.chain`'s chain id. */
  chainId?: number;
  token: Address;
  from: Address;
  to: Address;
  /** Decimal strings: base units / unix seconds. */
  value: string;
  validAfter: string;
  validBefore: string;
  /** 0x-prefixed 32-byte hex. */
  nonce: Hex;
  signature?: Hex;
  v?: number;
  r?: Hex;
  s?: Hex;
}

export const EIP3009_ABI = parseAbi([
  'function authorizationState(address authorizer, bytes32 nonce) view returns (bool)',
  'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)',
]);

const TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const;

export class AuthorizationError extends Error {
  constructor(
    readonly code: 'wrong_token' | 'wrong_chain' | 'bad_signature' | 'unsupported_chain',
    message: string,
  ) {
    super(message);
  }
}

function signatureOf(a: Authorization): Hex {
  if (a.signature) return a.signature;
  if (a.v === undefined || !a.r || !a.s)
    throw new AuthorizationError('bad_signature', 'authorization needs signature or v, r, s');
  return serializeSignature({ r: a.r, s: a.s, v: BigInt(a.v) });
}

/** Checks the token and the EIP-712 signature (it must recover `from`). Returns the owner (`from`). */
export async function verifyAuthorization(
  a: Authorization,
  opts: { chain: ChainKey },
): Promise<Address> {
  const domain = cashDomain(opts.chain);
  if (!domain)
    throw new AuthorizationError('unsupported_chain', `no EIP-3009 cash token on ${opts.chain}`);
  // Cross-chain funding (sign on A, trade on B) needs a bridge: out of scope, so refuse up front.
  if (a.chainId !== undefined && a.chainId !== domain.chainId)
    throw new AuthorizationError(
      'wrong_chain',
      `authorization is for chain ${a.chainId}, the buy is on ${opts.chain} (${domain.chainId}); sign on ${opts.chain}`,
    );
  if (getAddress(a.token) !== getAddress(domain.verifyingContract))
    throw new AuthorizationError(
      'wrong_token',
      `authorization token must be ${domain.verifyingContract} on ${opts.chain}`,
    );
  const ok = await verifyTypedData({
    address: a.from,
    domain,
    types: TYPES,
    primaryType: 'TransferWithAuthorization',
    message: {
      from: a.from,
      to: a.to,
      value: BigInt(a.value),
      validAfter: BigInt(a.validAfter),
      validBefore: BigInt(a.validBefore),
      nonce: a.nonce,
    },
    signature: signatureOf(a),
  }).catch(() => false);
  if (!ok)
    throw new AuthorizationError(
      'bad_signature',
      'authorization signature does not recover to from',
    );
  return getAddress(a.from);
}

/** transferWithAuthorization(..., v, r, s): the overload every FiatToken v2 version has. */
export function transferWithAuthorizationCalldata(a: Authorization): Hex {
  const { r, s, v, yParity } = parseSignature(signatureOf(a));
  const vv = v !== undefined ? Number(v) : yParity + 27;
  return encodeFunctionData({
    abi: EIP3009_ABI,
    functionName: 'transferWithAuthorization',
    args: [
      a.from,
      a.to,
      BigInt(a.value),
      BigInt(a.validAfter),
      BigInt(a.validBefore),
      a.nonce,
      vv,
      r,
      s,
    ],
  });
}
