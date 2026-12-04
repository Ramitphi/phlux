// Verify every candidate in registry.ts onchain and write out/tokens.json.
// Read-only: eth_call only, no transactions.
import { writeFileSync } from 'node:fs';
import { createPublicClient, http, erc20Abi, parseAbi, type PublicClient } from 'viem';
import { CANDIDATES, CHAINS, ONDO_GM_TOKEN_MANAGER } from './registry.js';

const gmAbi = parseAbi(['function gmTokenAccepted(address) view returns (bool)']);

const clients: Record<number, PublicClient> = {};
const client = (chainId: number) =>
  (clients[chainId] ??= createPublicClient({ transport: http(CHAINS[chainId].rpc, { retryCount: 6, retryDelay: 1500 }) }));

const out = [];
for (const c of CANDIDATES) {
  const pc = client(c.chainId);
  const token = { address: c.address, abi: erc20Abi } as const;
  const [name, symbol, decimals, totalSupply] = await Promise.all([
    pc.readContract({ ...token, functionName: 'name' }),
    pc.readContract({ ...token, functionName: 'symbol' }),
    pc.readContract({ ...token, functionName: 'decimals' }),
    pc.readContract({ ...token, functionName: 'totalSupply' }),
  ]);
  const checks: string[] = ['erc20 reads ok'];
  let verified = true;

  const manager = ONDO_GM_TOKEN_MANAGER[c.chainId];
  if (c.issuer === 'ondo' && manager) {
    const accepted = await pc.readContract({ address: manager, abi: gmAbi, functionName: 'gmTokenAccepted', args: [c.address] });
    checks.push(`GMTokenManager(${manager}).gmTokenAccepted = ${accepted}`);
    verified &&= accepted;
  }
  if (c.issuer !== 'stable' && !String(name).match(/ondo|robinhood|inc\.|class a|corporation|apple|nvidia|tesla|alphabet/i)) {
    checks.push(`unexpected name "${name}"`);
    verified = false;
  }
  if (c.issuer === 'coinbase') checks.push('B20 precompile (no bytecode); address from official Coinbase API');
  if (c.chainId === 4663 && c.issuer !== 'stable') checks.push('no onchain issuer registry known on 4663; paired in a Uniswap v4 StablePair pool (src/find-robinhood-pools.ts)');

  out.push({
    asset: c.asset,
    issuer: c.issuer,
    chain: CHAINS[c.chainId].name,
    chainId: c.chainId,
    address: c.address,
    name,
    symbol,
    decimals,
    totalSupply: (Number(totalSupply) / 10 ** decimals).toString(),
    source: c.source,
    verified,
    checks,
  });
  console.log(`${verified ? 'OK ' : 'BAD'} ${CHAINS[c.chainId].name.padEnd(9)} ${symbol.padEnd(8)} ${c.address} ${checks.slice(1).join('; ')}`);
}

writeFileSync(new URL('../out/tokens.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
console.log(`wrote out/tokens.json (${out.length} tokens)`);
