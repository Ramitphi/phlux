# ens

Vault names `<handle>.phluxtrade.eth` on ENSv2 (WP-20, WP-54). There is one Phlux agent, the fund manager; its own ENS name is the parent `phluxtrade.eth` (`manager.ts`, written by `POST /admin/ens/manager`). Each subname names one user's vault and carries `phlux.manager = <parent>`. Setup and costs are in [SETUP.md](./SETUP.md).

- `records.ts`: `buildRecords(profile)` → `{ addresses, texts }`. Coin types follow ENSIP-9/11 (Ethereum 60, Base, Robinhood). Text keys follow ENSIP-26 (`agent-context`, `agent-endpoint[web|a2a]`), plus `url`, `description` and `phlux.*` (`hcs.topic`, `hedera.account`, `capabilities`, `assets`, `owner`, `manager`). Vault description: `Phlux vault <name>, managed by <parent>`. The `agent-endpoint[*]` keys stay on vault names because the web profile page reads them; they point at the manager's shared API.
- `manager.ts`: `buildManagerRecords()` + `writeManagerRecords()` — the fund manager's records on the parent (ENSIP-26 `agent-context`, endpoints, url, description, Hedera account, HCS topic, ETH address). Touches only those keys, never `phlux.agent.<owner>`.
- `index.ts`:
  - `resolveAgent(name)` reads through viem's ENS actions (Universal Resolver)
  - `registerAgent({ handle, owner, records, dryRun })` writes one `multicall` to the parent's Permissioned Resolver. It runs as a dry run by default and broadcasts only with `dryRun:false` + `ENS_REGISTER_LIVE=true`
  - `findNameByOwner(owner)` finds an owner's name without needing old logs. It tries, in order: (a) the text `phlux.agent.<owner>` on the parent (written in the same `multicall` at registration); (b) the default handle `p<8hex>`; (c) a best-effort scan of the resolver logs (`owner.ts`). Every hit must still have `phlux.owner == owner`. Hits are cached for 10 min.
- API: `GET /v1/agents/:name` (a vault name, or the bare parent `phluxtrade.eth` for the manager), `GET /v1/agents/by-owner/:owner`, `POST /v1/agents` (`src/api/agents`).
