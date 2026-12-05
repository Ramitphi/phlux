// The chain calls the one-click buy makes, behind one interface so tests can mock them.
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  fallback,
  http,
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { getChain, rpcUrlsFor, type ChainKey } from '@phlux/config';

type Env = Record<string, string | undefined>;

export interface BuyChain {
  getCode(chain: ChainKey, address: Address): Promise<Hex | undefined>;
  read<T>(
    chain: ChainKey,
    call: { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] },
  ): Promise<T>;
  getBalance(chain: ChainKey, address: Address): Promise<bigint>;
  /** Sign with `key`, broadcast, wait for the receipt. Throws if it reverts. */
  send(chain: ChainKey, key: Hex, tx: { to: Address; data: Hex }): Promise<Hex>;
}

function viemChain(chain: ChainKey, env: Env) {
  const cfg = getChain(chain);
  return defineChain({
    id: cfg.chainId!,
    name: cfg.name,
    nativeCurrency: { name: cfg.nativeSymbol, symbol: cfg.nativeSymbol, decimals: 18 },
    rpcUrls: { default: { http: rpcUrlsFor(chain, env) } },
  });
}

export function rpcBuyChain(env: Env = process.env): BuyChain {
  const pub = (c: ChainKey) =>
    createPublicClient({
      chain: viemChain(c, env),
      transport: fallback(rpcUrlsFor(c, env).map((u) => http(u))),
    });
  return {
    getCode: (c, address) => pub(c).getCode({ address }),
    read: (c, call) => pub(c).readContract(call as never) as never,
    getBalance: (c, address) => pub(c).getBalance({ address }),
    async send(c, key, tx) {
      const wallet = createWalletClient({
        account: privateKeyToAccount(key),
        chain: viemChain(c, env),
        transport: http(rpcUrlsFor(c, env)[0]),
      });
      const hash = await wallet.sendTransaction(tx);
      const receipt = await pub(c).waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error(`tx ${hash} reverted`);
      return hash;
    },
  };
}
