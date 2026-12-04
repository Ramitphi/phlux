// Production wiring for quotePipeline: registry plugins, env-driven HCS logger, viem cash reads.
import { loadEnv } from '../env';
import { hcsLoggerFromEnv, type HcsLogger } from '../hedera/hcs';
import { loadReferenceSources, loadVenues } from '../registry';
import { readVaultCash } from './cash';
import type { PipelineDeps } from './index';

let hcs: HcsLogger | undefined;

export function defaultDeps(env: Record<string, string | undefined> = process.env): PipelineDeps {
  hcs ??= hcsLoggerFromEnv(loadEnv(env));
  return {
    venues: () => loadVenues(),
    references: () => loadReferenceSources(),
    hcs,
    topicId: env.HCS_TOPIC_ID?.trim() || undefined,
    cash: (vault) => readVaultCash(vault, env),
    agentName: env.AGENT_ENS_NAME?.trim() || undefined,
  };
}
