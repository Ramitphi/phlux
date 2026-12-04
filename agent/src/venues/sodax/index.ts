// venues/sodax: SODAX intents on Hedera (WP-12). See README.md.
import type { Venue } from '@phlux/config';
import { quoteSodax } from './quote';

export const venue: Venue = {
  kind: 'sodax',
  supports: (chain) => chain === 'hedera',
  quote: (req) => quoteSodax(req),
};

export { quoteSodax, BelowMinimumError, type SodaxQuoteRaw } from './quote';
export { executeIntent, type ExecuteIntentArgs } from './execute';
export { checkAssociation, type AssociationStatus } from './association';
