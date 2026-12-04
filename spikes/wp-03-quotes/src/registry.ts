// Candidate token registry for the WP-03 spike.
// Every address carries the URL it came from. `tokens.ts` re-verifies each one onchain
// (ERC-20 reads, plus Ondo's GMTokenManager.gmTokenAccepted() for Ondo tokens).

export type Issuer = 'ondo' | 'coinbase' | 'robinhood' | 'stable';

export interface Candidate {
  asset: string; // underlying (GOOGL, AAPL, ...) or the stablecoin symbol
  issuer: Issuer;
  chainId: number;
  address: `0x${string}`;
  source: string;
}

export const CHAINS: Record<number, { name: string; rpc: string }> = {
  1: { name: 'ethereum', rpc: 'https://ethereum-rpc.publicnode.com' },
  56: { name: 'bnb', rpc: 'https://bsc-rpc.publicnode.com' },
  8453: { name: 'base', rpc: 'https://base-rpc.publicnode.com' },
  4663: { name: 'robinhood', rpc: 'https://rpc.mainnet.chain.robinhood.com' },
};

// Ondo GMTokenManager per chain. Source: https://docs.ondo.finance/addresses ("Ondo Stocks").
// gmTokenAccepted(token) == true is the onchain proof that a token is a real Ondo Stock.
export const ONDO_GM_TOKEN_MANAGER: Record<number, `0x${string}`> = {
  1: '0x2c158BC456e027b2AfFCCadF1BDBD9f5fC4c5C8c',
  56: '0x91f8Aff3738825e8eB16FC6f6b1A7A4647bDB299',
};

const ONDO_API_DOC = 'https://docs.ondo.finance/api-reference/assets/get-contract-addresses-for-an-asset';
const ETH_SEARCH = 'https://eth.blockscout.com/api/v2/search?q=';
const CB_API = 'https://api.coinbase.com/v1/tokenized-stocks (documented at https://docs.base.org/specifications/b20/tokenized-stocks-on-base)';
const RH_POOLS = 'Uniswap v4 PoolManager Initialize events on Robinhood Chain (PoolManager from https://docs.uniswap.org/contracts/v4/deployments), see src/find-robinhood-pools.ts (StablePair hook pools)';

export const CANDIDATES: Candidate[] = [
  // --- Ondo on Ethereum (candidates from explorer search; verified by gmTokenAccepted) ---
  { asset: 'GOOGL', issuer: 'ondo', chainId: 1, address: '0xbA47214eDd2bb43099611b208f75E4b42FDcfEDc', source: `${ETH_SEARCH}GOOGLon` },
  { asset: 'AAPL', issuer: 'ondo', chainId: 1, address: '0x14c3abF95Cb9C93a8b82C1CdCB76D72Cb87b2d4c', source: ONDO_API_DOC },
  { asset: 'NVDA', issuer: 'ondo', chainId: 1, address: '0x2D1F7226Bd1F780AF6B9A49DCC0aE00E8Df4bDEE', source: `${ETH_SEARCH}NVIDIA` },
  { asset: 'TSLA', issuer: 'ondo', chainId: 1, address: '0xf6b1117ec07684D3958caD8BEb1b302bfD21103f', source: `${ETH_SEARCH}TSLAon` },
  // --- Ondo on BNB Chain (candidates from aggregators; verified by gmTokenAccepted) ---
  { asset: 'GOOGL', issuer: 'ondo', chainId: 56, address: '0x091fc7778e6932d4009b087b191d1ee3bac5729a', source: 'https://phantom.com/tokens/bnb/0x091fc7778e6932d4009b087b191d1ee3bac5729a' },
  { asset: 'AAPL', issuer: 'ondo', chainId: 56, address: '0x390a684EF9cADE28A7AD0DFa61AB1Eb3842618c4', source: ONDO_API_DOC },
  { asset: 'NVDA', issuer: 'ondo', chainId: 56, address: '0xa9ee28c80f960b889dfbd1902055218cba016f75', source: 'https://phantom.com/tokens/bnb/0xa9ee28c80f960b889dfbd1902055218cba016f75' },
  { asset: 'TSLA', issuer: 'ondo', chainId: 56, address: '0x2494b603319d4d9f9715c9f4496d9e0364b59d93', source: 'https://phantom.com/tokens/bnb/0x2494b603319d4d9f9715c9f4496d9e0364b59d93' },
  // --- Coinbase B20 stock tokens on Base (official Coinbase API) ---
  { asset: 'GOOGL', issuer: 'coinbase', chainId: 8453, address: '0xb2000000000000000000002D0BA3164cc74f58B7', source: CB_API },
  { asset: 'AAPL', issuer: 'coinbase', chainId: 8453, address: '0xb200000000000000000000C2e324d24d7eEcd1fb', source: CB_API },
  { asset: 'NVDA', issuer: 'coinbase', chainId: 8453, address: '0xb20000000000000000000078ee7ce2fE4908108C', source: CB_API },
  { asset: 'TSLA', issuer: 'coinbase', chainId: 8453, address: '0xb2000000000000000000001e800a7f5189430cD0', source: CB_API },
  // --- Robinhood Chain: Robinhood stock tokens + bridged Ondo, cross-checked by the StablePair pool scan ---
  { asset: 'GOOGL', issuer: 'robinhood', chainId: 4663, address: '0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3', source: 'https://www.quicknode.com/guides/robinhood/read-stock-tokens-data-onchain' },
  { asset: 'AAPL', issuer: 'robinhood', chainId: 4663, address: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9', source: RH_POOLS },
  { asset: 'NVDA', issuer: 'robinhood', chainId: 4663, address: '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC', source: RH_POOLS },
  { asset: 'TSLA', issuer: 'robinhood', chainId: 4663, address: '0x322F0929c4625eD5bAd873c95208D54E1c003b2d', source: RH_POOLS },
  { asset: 'GOOGL', issuer: 'ondo', chainId: 4663, address: '0xe10cc5f0cd0C90322ebEB33e7757B2c9090146DC', source: RH_POOLS },
  { asset: 'AAPL', issuer: 'ondo', chainId: 4663, address: '0x9Bf86418CaF2b7a939603d6c24219a77Bf7F9b33', source: RH_POOLS },
  { asset: 'NVDA', issuer: 'ondo', chainId: 4663, address: '0xf1b95AE4E7700b962714702EA53784Dc8492a856', source: RH_POOLS },
  { asset: 'TSLA', issuer: 'ondo', chainId: 4663, address: '0xB197F36C25BA9b66960688882A4dC595C6b04309', source: RH_POOLS },
  { asset: 'USDG', issuer: 'stable', chainId: 4663, address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', source: 'Paxos Global Dollar; the USDG leg the Uniswap Trading API routes through on 4663 (no Circle USDC found on Robinhood Chain)' },
  // --- Stablecoins ---
  { asset: 'USDC', issuer: 'stable', chainId: 1, address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', source: 'https://developers.circle.com/stablecoins/usdc-contract-addresses' },
  { asset: 'USDC', issuer: 'stable', chainId: 8453, address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', source: 'https://developers.circle.com/stablecoins/usdc-contract-addresses' },
  { asset: 'USDC', issuer: 'stable', chainId: 56, address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', source: 'https://www.bnbchain.org/en/blog (Binance-Peg USDC, not Circle-native)' },
  { asset: 'USDT', issuer: 'stable', chainId: 56, address: '0x55d398326f99059fF775485246999027B3197955', source: 'https://bscscan.com/token/0x55d398326f99059fF775485246999027B3197955 (Binance-Peg BSC-USD)' },
];
