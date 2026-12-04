import { describe, expect, it } from 'vitest';
import { loadEnv, PROXY_PLACEHOLDER } from '../src/env';

describe('loadEnv', () => {
  it('boots with an empty env using defaults and placeholders', () => {
    const env = loadEnv({});
    expect(env.PORT).toBe(8787);
    expect(env.HEDERA_NETWORK).toBe('mainnet');
    expect(env.OPENAI_API_KEY).toBe(PROXY_PLACEHOLDER);
    expect(env.OPENAI_MODEL).toBe('gpt-5.5');
    expect(env.UNISWAP_API_KEY).toBe(PROXY_PLACEHOLDER);
    expect(env.PYTH_API_KEY).toBeUndefined();
  });

  it('treats blank values as unset and coerces PORT', () => {
    const env = loadEnv({ PYTH_API_KEY: '  ', PORT: '9000', X402_PAYTO_HEDERA_ACCOUNT: '0.0.42' });
    expect(env.PYTH_API_KEY).toBeUndefined();
    expect(env.PORT).toBe(9000);
    expect(env.X402_PAYTO_HEDERA_ACCOUNT).toBe('0.0.42');
  });

  it('rejects malformed keys and ids', () => {
    expect(() => loadEnv({ AGENT_PRIVATE_KEY: '0x1234' })).toThrow(/AGENT_PRIVATE_KEY/);
    expect(() => loadEnv({ HEDERA_ACCOUNT_ID: 'alice' })).toThrow(/HEDERA_ACCOUNT_ID/);
    expect(() => loadEnv({ RPC_URL_BASE: 'not a url' })).toThrow(/RPC_URL_BASE/);
  });
});
