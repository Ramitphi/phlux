import type { Venue } from '@phlux/config';

export const venue: Venue = {
  kind: 'uniswap',
  supports: (chain) => chain === 'base',
  quote: async () => {
    throw new Error('fixture');
  },
};
