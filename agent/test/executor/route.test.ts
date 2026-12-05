import { describe, expect, it, vi } from 'vitest';
import { bearerOk, createExecuteApp } from '../../src/api/execute';
import { ExecutorError, type ExecuteResult } from '../../src/executor';

const VAULT = '0x1111111111111111111111111111111111111111';
const body = { asset: 'googl', chain: 'base', side: 'buy', notionalUsd: 50, vault: VAULT };

function setup(token: string | null = 's3cret', result?: ExecuteResult | Error) {
  const execute = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result ?? ({ status: 'needs_rebalance', shortfallUsd: 1, plan: null } as ExecuteResult);
  });
  const app = createExecuteApp({ execute, adminToken: () => token ?? undefined });
  const post = (b: unknown, auth?: string) =>
    app.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
      body: JSON.stringify(b),
    });
  return { execute, post };
}

describe('POST /v1/execute', () => {
  it('is disabled without ADMIN_TOKEN and rejects a wrong or missing bearer', async () => {
    expect((await setup(null).post(body, 'Bearer x')).status).toBe(503);
    const { post, execute } = setup();
    expect((await post(body)).status).toBe(401);
    expect((await post(body, 'Bearer nope')).status).toBe(401);
    expect(execute).not.toHaveBeenCalled();
  });

  it('defaults to a dry run and resolves the token from config', async () => {
    const { post, execute } = setup();
    const res = await post(body, 'Bearer s3cret');
    expect(res.status).toBe(200);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ dryRun: true, slippageBps: 50, chain: 'base', vault: VAULT }),
    );
    const call = execute.mock.calls[0] as unknown as [{ token: { asset: string; chain: string } }];
    expect(call[0].token).toMatchObject({ asset: 'GOOGL', chain: 'base' });
  });

  it('validates the body', async () => {
    const { post } = setup();
    expect((await post({ ...body, vault: 'nope' }, 'Bearer s3cret')).status).toBe(400);
    expect((await post({ ...body, side: 'sell' }, 'Bearer s3cret')).status).toBe(400);
    expect((await post({ ...body, asset: 'ZZZZ' }, 'Bearer s3cret')).status).toBe(400);
  });

  it('maps executor errors to 422', async () => {
    const { post } = setup('s3cret', new ExecutorError('vault_not_deployed', 'no code'));
    const res = await post(body, 'Bearer s3cret');
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ error: 'vault_not_deployed' });
  });
});

describe('bearerOk', () => {
  it('compares in constant time and handles odd input', () => {
    expect(bearerOk('Bearer abc', 'abc')).toBe(true);
    expect(bearerOk('Bearer abcd', 'abc')).toBe(false);
    expect(bearerOk('abc', 'abc')).toBe(false);
    expect(bearerOk(undefined, 'abc')).toBe(false);
    expect(bearerOk('Bearer ', '')).toBe(false);
  });
});
