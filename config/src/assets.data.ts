import type { Asset, ChainKey, IssuerToken } from './types';

// Verified stock-token data. Only entries a spike verified are listed; each carries its source.
//
// - Ondo (Ethereum): spikes/wp-03-quotes. Proof = GMTokenManager.gmTokenAccepted(token) == true,
//   manager from https://docs.ondo.finance/addresses. Holdability (spikes/wp-04-holdability):
//   contract-holdable; blocklist + Chainalysis sanctions check on from/to/operator, pause, BURNER_ROLE.
// - Coinbase (Base): B20 precompiles (8 decimals) from GET https://api.coinbase.com/v1/tokenized-stocks,
//   documented at https://docs.base.org/specifications/b20/tokenized-stocks-on-base. Holdability:
//   PolicyRegistry blocklist on sender/receiver/executor, seize, pause; no ERC-1271 permit.
// - Robinhood + bridged Ondo (Robinhood Chain): found via the Uniswap v4 StablePair hook pools
//   (spikes/wp-03-quotes/src/find-robinhood-pools.ts); names read onchain. Holdability (Robinhood
//   token): isBlocked on from/to/operator, pause, adminBurn. Ondo-on-Robinhood holdability untested.
// - SODAX (Hedera): HTS tokens from GET https://api.sodax.com/v1/swaps/tokens/hedera, cross-checked on
//   the mirror node (spikes/wp-05-hedera): 8 decimals, no KYC/freeze/wipe/pause key, no custom fees;
//   SODAX holds admin + supply keys. Receivers must associate each token before a swap.

const RH_EXPLORER = 'https://robinhoodchain.blockscout.com';
const COINBASE_SOURCE = 'https://api.coinbase.com/v1/tokenized-stocks';
const SODAX_SOURCE = 'https://api.sodax.com/v1/swaps/tokens/hedera';

const ondo = (chain: ChainKey, asset: string, address: string, source: string): IssuerToken => ({
  chain,
  address,
  decimals: 18,
  symbol: `${asset}on`,
  asset,
  issuer: 'ondo',
  source,
});

const coinbase = (asset: string, address: string): IssuerToken => ({
  chain: 'base',
  address,
  decimals: 8,
  symbol: `${asset}c`,
  asset,
  issuer: 'coinbase',
  source: COINBASE_SOURCE,
});

const robinhood = (asset: string, address: string): IssuerToken => ({
  chain: 'robinhood',
  address,
  decimals: 18,
  symbol: asset,
  asset,
  issuer: 'robinhood',
  source: `${RH_EXPLORER}/token/${address}`,
});

const sodax = (asset: string, tokenId: string): IssuerToken => ({
  chain: 'hedera',
  address: tokenId,
  decimals: 8,
  symbol: asset,
  asset,
  issuer: 'sodax',
  source: SODAX_SOURCE,
});

export const ASSET_DATA: Asset[] = [
  {
    symbol: 'GOOGL',
    name: 'Alphabet Class A',
    tokens: [
      ondo(
        'ethereum',
        'GOOGL',
        '0xbA47214eDd2bb43099611b208f75E4b42FDcfEDc',
        'https://eth.blockscout.com/api/v2/search?q=GOOGLon',
      ),
      coinbase('GOOGL', '0xb2000000000000000000002D0BA3164cc74f58B7'),
      robinhood('GOOGL', '0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3'),
      ondo(
        'robinhood',
        'GOOGL',
        '0xe10cc5f0cd0C90322ebEB33e7757B2c9090146DC',
        `${RH_EXPLORER}/token/0xe10cc5f0cd0C90322ebEB33e7757B2c9090146DC`,
      ),
      sodax('GOOGL', '0.0.10880462'),
    ],
  },
  {
    symbol: 'AAPL',
    name: 'Apple',
    tokens: [
      ondo(
        'ethereum',
        'AAPL',
        '0x14c3abF95Cb9C93a8b82C1CdCB76D72Cb87b2d4c',
        'https://docs.ondo.finance/api-reference/assets/get-contract-addresses-for-an-asset',
      ),
      coinbase('AAPL', '0xb200000000000000000000C2e324d24d7eEcd1fb'),
      robinhood('AAPL', '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9'),
      ondo(
        'robinhood',
        'AAPL',
        '0x9Bf86418CaF2b7a939603d6c24219a77Bf7F9b33',
        `${RH_EXPLORER}/token/0x9Bf86418CaF2b7a939603d6c24219a77Bf7F9b33`,
      ),
      sodax('AAPL', '0.0.10840033'),
    ],
  },
  {
    symbol: 'NVDA',
    name: 'NVIDIA',
    tokens: [
      ondo(
        'ethereum',
        'NVDA',
        '0x2D1F7226Bd1F780AF6B9A49DCC0aE00E8Df4bDEE',
        'https://eth.blockscout.com/api/v2/search?q=NVIDIA',
      ),
      coinbase('NVDA', '0xb20000000000000000000078ee7ce2fE4908108C'),
      robinhood('NVDA', '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC'),
      ondo(
        'robinhood',
        'NVDA',
        '0xf1b95AE4E7700b962714702EA53784Dc8492a856',
        `${RH_EXPLORER}/token/0xf1b95AE4E7700b962714702EA53784Dc8492a856`,
      ),
      sodax('NVDA', '0.0.10839711'),
    ],
  },
  {
    symbol: 'TSLA',
    name: 'Tesla',
    tokens: [
      ondo(
        'ethereum',
        'TSLA',
        '0xf6b1117ec07684D3958caD8BEb1b302bfD21103f',
        'https://eth.blockscout.com/api/v2/search?q=TSLAon',
      ),
      coinbase('TSLA', '0xb2000000000000000000001e800a7f5189430cD0'),
      robinhood('TSLA', '0x322F0929c4625eD5bAd873c95208D54E1c003b2d'),
      ondo(
        'robinhood',
        'TSLA',
        '0xB197F36C25BA9b66960688882A4dC595C6b04309',
        `${RH_EXPLORER}/token/0xB197F36C25BA9b66960688882A4dC595C6b04309`,
      ),
      sodax('TSLA', '0.0.10840034'),
    ],
  },
];
