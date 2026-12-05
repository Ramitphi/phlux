import { describe, expect, it } from 'vitest';
import { registerBody } from '../../src/api/agents';

const A = '0x1111111111111111111111111111111111111111';

describe('POST /v1/agents body', () => {
  it('accepts an address for Ethereum and every vault chain, Arbitrum included', () => {
    const body = registerBody.parse({
      handle: 'alice',
      owner: A,
      addresses: { ethereum: A, base: A, robinhood: A, arbitrum: A },
    });
    expect(Object.keys(body.addresses!).sort()).toEqual([
      'arbitrum',
      'base',
      'ethereum',
      'robinhood',
    ]);
  });
});
