import { describe, expect, it } from 'vitest';
import { isLive } from '../../src/live';

describe('isLive (WP-45: live by default, "false" is the kill switch)', () => {
  it('is on when unset, empty or anything but "false"', () => {
    expect(isLive('EXECUTE_LIVE', {})).toBe(true);
    expect(isLive('VAULTS_LIVE', { VAULTS_LIVE: '' })).toBe(true);
    expect(isLive('ENS_REGISTER_LIVE', { ENS_REGISTER_LIVE: 'true' })).toBe(true);
  });
  it('is off only for "false" (any case, trimmed)', () => {
    expect(isLive('EXECUTE_LIVE', { EXECUTE_LIVE: 'false' })).toBe(false);
    expect(isLive('VAULTS_LIVE', { VAULTS_LIVE: ' FALSE ' })).toBe(false);
  });
});
