// Agent-local types not (yet) in @phlux/config. Candidates to move there; see WP-10 Follow-ups.
import type { Hono } from 'hono';
import type { ReferencePrice } from '@phlux/config';

/** A reference-price provider (Chainlink, Pyth, ...). Discovered from `src/reference/<name>/index.ts`. */
export interface ReferenceSource {
  /** e.g. 'chainlink', 'pyth'. Matches `ReferencePrice.source`. */
  id: string;
  /** false when a required key/RPC is missing; the agent reports the source as unavailable. */
  available(): boolean;
  /** null = no feed for this asset. */
  price(asset: string): Promise<ReferencePrice | null>;
}

/** An HTTP route module. Discovered from `src/api/<name>/index.ts` and mounted at `basePath`. */
export interface ApiRoute {
  basePath: string;
  app: Hono;
}
