import { Hono } from 'hono';
import type { ApiRoute } from '../../../../src/types.local';

export const route: ApiRoute = {
  basePath: '/echo',
  app: new Hono().get('/', (c) => c.text('echo')),
};
