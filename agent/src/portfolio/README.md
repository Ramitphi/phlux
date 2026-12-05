# portfolio (WP-34)

`GET /v1/ui/portfolio?evm=0x…&hedera=0.0.x` (route: `src/api/portfolio`). Free, no x402. Either
param is optional; at least one is required. Returns
`{ totalUsd, holdings[], errors[], pricedAt }`; only non-zero balances are listed.

| Chain | How | What |
| --- | --- | --- |
| Vault chains (`VAULT_CHAINS`: Base, Robinhood, Arbitrum) | one viem `multicall` per chain (Multicall3 address from `viem/chains`), RPCs via `rpcUrlsFor` | native ETH, the chain's cash token, every stock token in `@phlux/config` |
| Hedera | mirror node `/api/v1/accounts/{id}` + `/accounts/{id}/tokens` | HBAR + all HTS tokens; ids in config map to symbols, unknown ones get `kind:'other'` and their id as symbol |

Prices (cached per request): cash = $1; stocks via the pipeline's reference sources
(`referencePrice` over `loadReferenceSources()`); HBAR = `X402_HBAR_USD` (default 0.048); ETH goes
through the same reference path, which answers null until config has an ETH/USD feed. A failed price
→ `valueUsd: null`. Each chain has a 6 s timeout and fails into `errors[]` on its own.

Env: `UI_ENABLED=false` → 404 · `HEDERA_NETWORK` (default **mainnet** here) · `X402_HBAR_USD` ·
`RPC_URL_<CHAIN>`. Rate limit: 30 req/min/IP (in-memory, per instance).
