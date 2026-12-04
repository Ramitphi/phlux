// Vercel function entry, bundled by scripts/vercel-build.ts into .vercel/output.
// Node.js runtime (the Hedera SDK needs Node, not Edge): classic `(req, res)` handler.
import { getRequestListener } from '@hono/node-server';
import { Hono } from 'hono';
import { createApp } from './server';

/** Exported for tests: `app.fetch(new Request('…/health'))`. */
export const app = new Hono().route('/', await createApp());

export default getRequestListener(app.fetch);
