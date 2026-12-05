// Coinbase CDP API-key JWT for the CDP x402 facilitator (Base mainnet), with node:crypto only.
// Format per https://docs.cdp.coinbase.com/api-reference/v2/authentication: a 2-minute JWT
// (iss "cdp", sub = key id, uris = ["<METHOD> <host><path>"]) signed EdDSA (Ed25519 keys,
// base64 secret = 32-byte seed + 32-byte public key) or ES256 (legacy EC PEM keys).
import { createPrivateKey, randomBytes, sign, type KeyObject } from 'node:crypto';

export interface CdpKey {
  id: string;
  secret: string;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');
// PKCS#8 DER prefix for an Ed25519 private key (RFC 8410); the 32-byte seed follows.
const ED25519_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');

function loadKey(secret: string): { alg: 'EdDSA' | 'ES256'; key: KeyObject } {
  const s = secret.replace(/\\n/g, '\n').trim();
  if (s.includes('BEGIN')) return { alg: 'ES256', key: createPrivateKey(s) };
  const raw = Buffer.from(s, 'base64');
  if (raw.length !== 64)
    throw new Error('CDP_API_KEY_SECRET: expected Ed25519 (64 bytes b64) or EC PEM');
  const der = Buffer.concat([ED25519_PKCS8, raw.subarray(0, 32)]);
  return { alg: 'EdDSA', key: createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }) };
}

/** Signs a CDP JWT for one request (`method` + full URL). */
export function cdpJwt(k: CdpKey, method: string, url: string, now = Date.now()): string {
  const { alg, key } = loadKey(k.secret);
  const u = new URL(url);
  const iat = Math.floor(now / 1000);
  const header = { alg, kid: k.id, typ: 'JWT', nonce: randomBytes(16).toString('hex') };
  const claims = {
    sub: k.id,
    iss: 'cdp',
    nbf: iat,
    exp: iat + 120,
    uris: [`${method} ${u.host}${u.pathname}`],
  };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const sig =
    alg === 'EdDSA'
      ? sign(null, Buffer.from(input), key)
      : sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  return `${input}.${b64url(sig)}`;
}

/** `createAuthHeaders` for HTTPFacilitatorClient: a fresh JWT per facilitator endpoint. */
export function cdpAuthHeaders(k: CdpKey, facilitatorUrl: string) {
  const base = facilitatorUrl.replace(/\/$/, '');
  const auth = (method: string, path: string) => ({
    Authorization: `Bearer ${cdpJwt(k, method, `${base}/${path}`)}`,
  });
  return async () => ({
    verify: auth('POST', 'verify'),
    settle: auth('POST', 'settle'),
    supported: auth('GET', 'supported'),
  });
}
