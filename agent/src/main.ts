import { serve } from '@hono/node-server';
import { loadEnv } from './env';
import { logger } from './logger';
import { createApp } from './server';

const env = loadEnv();
const app = await createApp();
serve({ fetch: app.fetch, port: env.PORT }, (info) =>
  logger.info({ port: info.port }, 'phlux agent listening'),
);
