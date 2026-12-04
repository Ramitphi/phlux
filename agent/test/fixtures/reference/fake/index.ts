import type { ReferenceSource } from '../../../../src/types.local';

export const reference: ReferenceSource = {
  id: 'fake',
  available: () => false,
  price: async () => null,
};
