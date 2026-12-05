# WP-38c: Arbitrum as a vault chain everywhere (provenance)

## What was asked
The orchestrator asked for Arbitrum One to be counted wherever a *vault chain* is listed. PR #50 had added
Arbitrum to config (non-tradeable, CCTP rail) but nothing read vault USDC there yet. The brief: add one source
of truth in config and use it for vault cash, ranking sources, the portfolio, ENS address records, the HCS
schema and the web chain lists. Builder decision: vaults live on Base, Robinhood Chain and Arbitrum, and
Ethereum is quote-only.

## What the AI produced
- `config/src/chains/index.ts`: `VAULT_CHAINS = ['base', 'robinhood', 'arbitrum']`, `VaultChainKey`, `isVaultChain`.
- `agent/src/pipeline/cash.ts`: vault cash is read on every vault chain, including non-tradeable Arbitrum,
  and no longer on Ethereum.
- `agent/src/ranking/rank.ts`: any chain holding cash can be a rebalance source, and a buy quote on a
  non-tradeable chain is marked unreachable ("cash-only").
- `agent/src/portfolio/index.ts`: scans `VAULT_CHAINS` (Arbitrum USDC and ETH in, Ethereum out).
- `agent/src/ens/records.ts`, `agent/src/api/agents/index.ts`: ENS address chains are `['ethereum', ...VAULT_CHAINS]`
  (Ethereum keeps coin type 60, the default address; Arbitrum uses ENSIP-11 coin type 0x80000000|42161).
  The `/v1/agents` body schema is derived from that list.
- `agent/src/hedera/hcs/schema.ts`: `arbitrum` added to the chain enum.
- `web/src/lib/wagmi.ts`: `WEB_CHAINS` comes from `VAULT_CHAINS`, with Base first, so vault prediction now
  reads Base instead of Ethereum. `web/src/lib/onboard.ts` mirrors the ENS list.
- Tests: config vault-chain test, Arbitrum-cash→Base-buy over CCTP, Arbitrum buy quote unreachable, the portfolio
  scanning Arbitrum, ENS coin type, and the agents body accepting Arbitrum.

## What the human decided
The builder chose the vault chains (Base, Robinhood, Arbitrum) and made Ethereum quote-only. The AI chose
to keep Ethereum in the ENS address list (coin type 60) and flagged that choice for review.

## Uniswap integration
No Uniswap code changed. Arbitrum stays non-tradeable, so the pipeline still sends no Uniswap quotes for it.
