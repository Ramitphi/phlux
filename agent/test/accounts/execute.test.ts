import { describe, expect, it, vi } from 'vitest';
import type { Address } from 'viem';
import type { PipelineResponse } from '../../src/pipeline';
import { ExecutorError, type executeTrade } from '../../src/executor';
import { tradeExecutor } from '../../src/api/accounts/execute';
import type { ExecuteRequest } from '../../src/accounts';
import { VAULT, pipelineDeps } from './helpers';
import { quotePipeline } from '../../src/pipeline';

const OWNER = '0x6666666666666666666666666666666666666666' as Address;

async function request(over: Partial<ExecuteRequest> = {}): Promise<ExecuteRequest> {
  const pipeline: PipelineResponse = await quotePipeline(
    { asset: 'GOOGL', side: 'buy', notionalUsd: 50, vault: VAULT },
    pipelineDeps(),
  );
  const best = pipeline.ranked[0]!;
  return {
    owner: OWNER,
    vault: VAULT,
    chain: best.chain,
    venue: best.venue,
    asset: 'GOOGL',
    side: 'buy',
    notionalUsd: 50,
    pipeline,
    dryRun: true,
    ...over,
  };
}

type Run = typeof executeTrade;

describe('tradeExecutor (default ExecuteFn for intents)', () => {
  it('runs executeTrade on the winning EVM row against the owner vault, dry run by default', async () => {
    const run = vi.fn(async () => ({ status: 'dry_run', to: VAULT })) as unknown as Run;
    const r = await tradeExecutor(run)(await request());
    expect(r).toMatchObject({ status: 'dry_run' });
    const [arg] = (run as unknown as { mock: { calls: [Parameters<Run>[0]][] } }).mock.calls[0]!;
    expect(arg).toMatchObject({ vault: VAULT, chain: 'base', side: 'buy', dryRun: true });
    expect(arg.token).toMatchObject({ chain: 'base' });
  });

  it('passes dryRun:false through; the executor keeps its own live gates', async () => {
    const run = vi.fn(async () => ({ status: 'needs_rebalance', shortfallUsd: 10, plan: null }));
    const r = await tradeExecutor(run as unknown as Run)(await request({ dryRun: false }));
    expect(r).toMatchObject({ status: 'needs_rebalance' });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false }));
  });

  it('a Hedera winner returns the plan without calling the executor', async () => {
    const run = vi.fn();
    const r = await tradeExecutor(run as unknown as Run)(
      await request({ chain: 'hedera', venue: 'sodax' }),
    );
    expect(r).toMatchObject({ status: 'not-configured', plan: { chain: 'hedera' } });
    expect(run).not.toHaveBeenCalled();
  });

  it('executor errors (e.g. vault not deployed yet) come back as a result, not a 500', async () => {
    const run = vi.fn(async () => {
      throw new ExecutorError('vault_not_deployed', 'no vault code');
    });
    const r = await tradeExecutor(run as unknown as Run)(await request());
    expect(r).toEqual({ status: 'error', code: 'vault_not_deployed', message: 'no vault code' });
  });
});
