# ens

Agent names `<handle>.phluxtrade.eth` on ENSv2 (WP-20). Setup and costs are in [SETUP.md](./SETUP.md).

- `records.ts`: `buildRecords(profile)` → `{ addresses, texts }`. Coin types follow ENSIP-9/11 (Ethereum 60, Base, Robinhood). Text keys follow ENSIP-26 (`agent-context`, `agent-endpoint[web|a2a]`), plus `url`, `description` and `phlux.*` (`hcs.topic`, `hedera.account`, `capabilities`, `assets`, `owner`).
- `index.ts`:
  - `resolveAgent(name)` reads through viem's ENS actions (Universal Resolver)
  - `registerAgent({ handle, owner, records, dryRun })` writes one `multicall` to the parent's Permissioned Resolver. It runs as a dry run by default and broadcasts only with `dryRun:false` + `ENS_REGISTER_LIVE=true`
- API: `GET /v1/agents/:name`, `POST /v1/agents` (`src/api/agents`).
