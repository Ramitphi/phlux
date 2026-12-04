// Task 5: can this host reach Hedera? Free queries only: AccountBalanceQuery (gRPC), JSON-RPC relay, mirror node.
import { AccountBalanceQuery, Client } from '@hashgraph/sdk';
import { getJson, postJson, writeOut } from './lib.ts';

const ACCOUNT = '0.0.98'; // network fee account; always exists
// Sources: https://docs.hedera.com/hedera/core-concepts/smart-contracts/json-rpc-relay · https://docs.hedera.com/hedera/sdks-and-apis/rest-api
const NETS = {
  testnet: { relay: 'https://testnet.hashio.io/api', mirror: 'https://testnet.mirrornode.hedera.com/api/v1' },
  mainnet: { relay: 'https://mainnet.hashio.io/api', mirror: 'https://mainnet-public.mirrornode.hedera.com/api/v1' },
} as const;

async function timed<T>(fn: () => Promise<T>) {
  const t0 = performance.now();
  try {
    const value = await fn();
    return { ok: true, ms: Math.round(performance.now() - t0), value };
  } catch (e: any) {
    return { ok: false, ms: Math.round(performance.now() - t0), error: `${e?.name ?? 'Error'}: ${String(e?.message ?? e).slice(0, 400)}` };
  }
}

async function grpcBalance(net: 'testnet' | 'mainnet') {
  const client = net === 'testnet' ? Client.forTestnet() : Client.forMainnet();
  client.setRequestTimeout(20_000).setMaxAttempts(3);
  try {
    const bal = await new AccountBalanceQuery().setAccountId(ACCOUNT).execute(client); // free query, no operator needed
    return { hbars: bal.hbars.toString(), nodesTried: Object.keys(client.network).length };
  } finally {
    client.close();
  }
}

const rpc = (url: string, method: string) => postJson(url, { jsonrpc: '2.0', id: 1, method, params: [] });

const report: Record<string, unknown> = {
  checkedAt: new Date().toISOString(),
  node: process.version,
  egress: process.env.HTTPS_PROXY ? 'via HTTPS_PROXY (CONNECT proxy)' : 'direct',
  note: 'Hedera consensus nodes speak gRPC on ports 50211/50212. An HTTPS-only CONNECT proxy cannot carry that, so a gRPC failure here says nothing about a normal agent host.',
};
for (const net of ['testnet', 'mainnet'] as const) {
  const { relay, mirror } = NETS[net];
  report[net] = {
    grpcAccountBalanceQuery: await timed(() => grpcBalance(net)),
    jsonRpcRelay: await timed(async () => {
      const [chainId, block] = await Promise.all([rpc(relay, 'eth_chainId'), rpc(relay, 'eth_blockNumber')]);
      return { url: relay, chainId: Number(chainId.result), blockNumber: Number(block.result) };
    }),
    mirrorNode: await timed(async () => {
      const [acct, blocks] = await Promise.all([getJson(`${mirror}/accounts/${ACCOUNT}`), getJson(`${mirror}/blocks?limit=1`)]);
      return { url: mirror, balanceTinybar: acct.balance?.balance, latestBlock: blocks.blocks?.[0]?.number, latestBlockTs: blocks.blocks?.[0]?.timestamp?.to };
    }),
  };
}
console.log(JSON.stringify(report, null, 2));
writeOut('connectivity.json', report);
process.exit(0);
