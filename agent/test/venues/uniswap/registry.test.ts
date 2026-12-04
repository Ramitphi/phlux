import { describe, expect, it } from 'vitest';
import { loadVenues } from '../../../src/registry';

describe('uniswap venue registration', () => {
  it('is discovered by the venue registry', async () => {
    expect((await loadVenues()).map((v) => v.kind)).toContain('uniswap');
  });
});
