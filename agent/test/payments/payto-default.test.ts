import { afterEach, describe, expect, it, vi } from 'vitest';
import { payToHedera } from '../../src/payments/options';

describe('payToHedera', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('falls back to the agent account when X402_PAYTO_HEDERA_ACCOUNT is unset', () => {
    vi.stubEnv('X402_PAYTO_HEDERA_ACCOUNT', '');
    vi.stubEnv('HEDERA_ACCOUNT_ID', '0.0.10977024');
    expect(payToHedera()).toBe('0.0.10977024');
  });

  it('prefers X402_PAYTO_HEDERA_ACCOUNT when set', () => {
    vi.stubEnv('X402_PAYTO_HEDERA_ACCOUNT', '0.0.42');
    vi.stubEnv('HEDERA_ACCOUNT_ID', '0.0.10977024');
    expect(payToHedera()).toBe('0.0.42');
  });
});
