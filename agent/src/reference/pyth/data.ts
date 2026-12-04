// Pyth price feed ids, verified in spike WP-06 (spikes/wp-06-data/out/pyth.json, 2026-12-04).
// Source: https://www.pyth.network/developers/price-feed-ids (Hermes /v2/price_feeds metadata).
// Hermes needs an API key since 2026-08-26:
// https://docs.pyth.network/price-feeds/core/api-instances-and-providers/hermes
export const HERMES_URL = 'https://hermes.pyth.network';

export interface PythIds {
  /** `Equity.US.X/USD`: regular session only (publishes 09:30-16:00 ET). */
  regular: `0x${string}`;
  /** `Equity.Index.X/USD`: 24/7. */
  allDay: `0x${string}`;
}

export const PYTH_IDS: Record<string, PythIds> = {
  GOOGL: {
    regular: '0x5a48c03e9b9cb337801073ed9d166817473697efff0d138874e0f6a33d6d5aa6',
    allDay: '0xad519718d387de4f0d7d29ea16a3730ce42e49c59fef6fba6fc9bac477645f6f',
  },
  AAPL: {
    regular: '0x49f6b65cb1de6b10eaf75e7c03ca029c306d0357e91b5311b175084a5ad55688',
    allDay: '0xaaba35e6f33fb973bb2201d48a79ae24795affa6ba8bd50a93dcaf7da0030f36',
  },
  NVDA: {
    regular: '0xb1073854ed24cbc755dc527418f52b7d271f6cc967bbf8d8129112b18860a593',
    allDay: '0xa470c4ac46f44b547b2cba52338f311fb642b79375ce5f0cfd5cb5b99227b852',
  },
  TSLA: {
    regular: '0x16dad506d7db8da01c87581c87ca897a012a153557d4d578c3b9c9e1bc0632f1',
    allDay: '0xe6da44bff5b8b06897a3739dd331b440d6662595bb862e37046892c568ae3fc0',
  },
};
