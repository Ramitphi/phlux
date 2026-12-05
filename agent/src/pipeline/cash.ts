// Vault cash per vault chain (USD stablecoin), read via viem. Hedera (HTS) is not read yet: see README.
// Non-tradeable vault chains (Arbitrum) are read too: their cash is a rebalancing source.
import { createPublicClient, erc20Abi, fallback, http, type Address } from 'viem';
import { VAULT_CHAINS, getChain, rpcUrlsFor, type ChainKey } from '@phlux/config';
import type { CashByChain } from '../ranking';

/** `RPC_URL_<CHAIN>` env overrides first, then the public RPCs from @phlux/config. */
export async function readVaultCash(
  vault: Address,
  env: Record<string, string | undefined> = process.env,
): Promise<CashByChain> {
  const evm = VAULT_CHAINS.filter((c) => getChain(c).cash?.address.startsWith('0x'));
  const rows = await Promise.all(
    evm.map(async (c): Promise<[ChainKey, number]> => {
      const cash = getChain(c).cash!;
      const client = createPublicClient({
        transport: fallback(rpcUrlsFor(c, env).map((u) => http(u))),
      });
      const bal = await client
        .readContract({
          address: cash.address as Address,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [vault],
        })
        .catch(() => 0n);
      return [c, Number(bal) / 10 ** cash.decimals];
    }),
  );
  return Object.fromEntries(rows);
}
