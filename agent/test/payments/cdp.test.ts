import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cdpAuthHeaders, cdpJwt } from '../../src/payments/cdp';
import { CDP_FACILITATOR } from '../../src/payments/options';

const parts = (jwt: string) => {
  const [h, p, s] = jwt.split('.');
  const dec = (x: string) => JSON.parse(Buffer.from(x, 'base64url').toString());
  return {
    header: dec(h!),
    claims: dec(p!),
    input: `${h}.${p}`,
    sig: Buffer.from(s!, 'base64url'),
  };
};

describe('CDP JWT', () => {
  it('Ed25519 key (base64 seed+pub) -> EdDSA JWT with uris claim', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
    const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
    const secret = Buffer.concat([seed, pub]).toString('base64');
    const jwt = cdpJwt(
      { id: 'key-1', secret },
      'POST',
      `${CDP_FACILITATOR}/verify`,
      1_700_000_000_000,
    );
    const { header, claims, input, sig } = parts(jwt);
    expect(header).toMatchObject({ alg: 'EdDSA', kid: 'key-1', typ: 'JWT' });
    expect(header.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(claims).toEqual({
      sub: 'key-1',
      iss: 'cdp',
      nbf: 1_700_000_000,
      exp: 1_700_000_120,
      uris: ['POST api.cdp.coinbase.com/platform/v2/x402/verify'],
    });
    expect(verify(null, Buffer.from(input), publicKey, sig)).toBe(true);
  });

  it('legacy EC PEM key (escaped newlines) -> ES256 JWT', () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pem = privateKey.export({ format: 'pem', type: 'sec1' }).toString().replace(/\n/g, '\\n');
    const { header, input, sig } = parts(
      cdpJwt({ id: 'k', secret: pem }, 'GET', `${CDP_FACILITATOR}/supported`),
    );
    expect(header.alg).toBe('ES256');
    const ok = verify(
      'sha256',
      Buffer.from(input),
      { key: createPublicKey(privateKey), dsaEncoding: 'ieee-p1363' },
      sig,
    );
    expect(ok).toBe(true);
  });

  it('auth headers sign each endpoint separately', async () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pem = privateKey.export({ format: 'pem', type: 'sec1' }).toString();
    const h = await cdpAuthHeaders({ id: 'k', secret: pem }, CDP_FACILITATOR)();
    const uri = (a: string) => parts(a.replace('Bearer ', '')).claims.uris[0];
    expect(uri(h.verify.Authorization)).toBe('POST api.cdp.coinbase.com/platform/v2/x402/verify');
    expect(uri(h.settle.Authorization)).toBe('POST api.cdp.coinbase.com/platform/v2/x402/settle');
    expect(uri(h.supported.Authorization)).toBe(
      'GET api.cdp.coinbase.com/platform/v2/x402/supported',
    );
  });

  it('rejects a malformed secret', () => {
    expect(() => cdpJwt({ id: 'k', secret: 'abc' }, 'GET', CDP_FACILITATOR)).toThrow(
      /CDP_API_KEY_SECRET/,
    );
  });
});
