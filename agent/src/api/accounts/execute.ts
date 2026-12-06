// Default ExecuteFn for /v1/accounts/:owner/intents: the WP-17 executor (`executeTrade`) on the
// winning EVM row, against the owner's vault. Dry run unless the body says dryRun:false, and even then
// the executor's own gates (EXECUTE_LIVE=true + AGENT_PRIVATE_KEY) decide whether anything is sent.
import { getChain, tokensFor } from '@phlux/config';
import { ExecutorError, executeTrade } from '../../executor';
import { DEFAULT_POLICY } from '../../pipeline';
import { notConfiguredExecute, type ExecuteFn } from '../../accounts';

export function tradeExecutor(run: typeof executeTrade = executeTrade): ExecuteFn {
  return async (req) => {
    const cfg = getChain(req.chain);
    // Hedera (SODAX) and other non-EVM winners: return the plan, as before.
    if (cfg.kind !== 'evm' || !cfg.tradeable) return notConfiguredExecute(req);
    const row = req.pipeline.ranked.find((r) => r.chain === req.chain && r.venue === req.venue);
    const token = tokensFor(req.asset, req.chain).find(
      (t) => t.symbol === row?.token && t.issuer === row?.issuer,
    );
    if (!token) return { status: 'error', code: 'bad_request', message: 'winning token not found' };
    try {
      const r = await run({
        token,
        vault: req.vault,
        chain: req.chain,
        side: req.side,
        notionalUsd: req.notionalUsd,
        slippageBps: DEFAULT_POLICY.maxSlippageBps,
        dryRun: req.dryRun === true ? true : false,
        policy: DEFAULT_POLICY,
      });
      return r as unknown as Awaited<ReturnType<ExecuteFn>>;
    } catch (e) {
      // e.g. vault_not_deployed: the owner has not sent the createVault tx on this chain yet.
      if (e instanceof ExecutorError) return { status: 'error', code: e.code, message: e.message };
      throw e;
    }
  };
}
