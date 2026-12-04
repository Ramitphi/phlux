import { describe, expect, it } from 'vitest';
import { loadReferenceSources } from '../../src/registry';

describe('reference registry', () => {
  it('discovers the chainlink and pyth sources', async () => {
    expect((await loadReferenceSources()).map((r) => r.id)).toEqual(['chainlink', 'pyth']);
  });
});
