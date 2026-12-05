# ENS setup for agent names (one-time, builder)

Each agent is `<handle>.phluxtrade.eth`. Its records live on the **ENSv2 Permissioned Resolver** that `phluxtrade.eth` already uses. The Universal Resolver passes the full subname to that resolver (wildcard, ENSIP-10), so every ENS-aware client (viem, ethers, the ENS app) sees them. No L2, gateway or new contract is needed.

## Why not Durin

Durin's shared L1 resolver (`0x8A968aB9eb8C084FBC44c531058Fc9ef945c3D61`) authorizes `setL2Registry()` against the **ENSv1** registry (`ens.owner(node)`, plus the NameWrapper). `phluxtrade.eth` was registered through the ENSv2 ETHRegistrar, and on 2026-12-04 the v1 registry returns `owner = 0x0` and `resolver = 0x0` for it, so `setL2Registry` would revert with `Unauthorized`. Using Durin would mean deploying a modified L1 resolver to mainnet. The ENSv2 approach below needs no deployment, and it's the integration the ENS prize asks for.

Sources: [durin L1Resolver.sol](https://github.com/namestonehq/durin/blob/main/src/L1Resolver.sol) · [ENSv2 Issuing Subnames](https://docs.ens.domains/ensv2/subnames) · [Permissioned Resolver](https://docs.ens.domains/ensv2/permissioned-resolver)

## State read from mainnet (2026-12-04)

|                                                | Value                                                                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `phluxtrade.eth` resolver (Universal Resolver) | `0x2a4dF28898223bA336137248892F54622D08b6a4` (UUPS proxy → impl `0x565b0F45…57C5`)                                        |
| `addr(phluxtrade.eth)`                         | `0x02f9be9D8844aFe421fE622025956340963E7a22` (holds the root text role on the resolver)                                   |
| Selectors present in impl                      | `setText(bytes,string,string)`, `setAddress(bytes,uint256,bytes)`, `multicall(bytes[])`, `grantRootRoles`, `hasRootRoles` |
| `alice.phluxtrade.eth` today                   | resolves to empty (wildcard reaches the resolver; no records yet)                                                         |

## Steps

1. **Pick the registrar key.** This is the EVM address of `AGENT_PRIVATE_KEY`; the agent signs record writes with it. Fund it with ~0.01 ETH on mainnet (about 4–6 agents at 1–2 gwei).
2. **Grant it setter roles** on the resolver, from `0x02f9…7a22` (the account that holds the resolver's admin roles). Call
   `grantRootRoles(17, <agent address>)` on `0x2a4dF28898223bA336137248892F54622D08b6a4`, where `17 = ROLE_SET_ADDRESS (1) | ROLE_SET_TEXT (16)`.
   Use Etherscan "Write as Proxy" or `cast send 0x2a4d…b6a4 "grantRootRoles(uint256,address)" 17 <agent> --rpc-url <mainnet>`.
   Cost: ~64k gas (≈ $0.17 at 1.7 gwei).
3. **Set env vars** on the agent (Vercel):

   | Var                   | Value                                       | Notes                                                                                                                                                                                                                                                               |
   | --------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `ENS_PARENT`          | `phluxtrade.eth`                            | default                                                                                                                                                                                                                                                             |
   | `ENS_RESOLVER`        | (optional)                                  | Default: discovered via ENS from `ENS_PARENT`                                                                                                                                                                                                                       |
   | `RPC_URL_ETHEREUM`    | mainnet RPC                                 | optional; defaults from `@phlux/config`                                                                                                                                                                                                                             |
   | `AGENT_PRIVATE_KEY`   | registrar key from step 1                   | already in `agent/.env.example`                                                                                                                                                                                                                                     |
   | `ENS_REGISTER_LIVE`   | `true`                                      | **only** when you want `POST /v1/agents {dryRun:false}` to broadcast                                                                                                                                                                                                |
   | `PUBLIC_BASE_URL`     | e.g. `https://<agent>.vercel.app`           | used for the `agent-endpoint[web]` / `agent-endpoint[a2a]` (agent card) records                                                                                                                                                                                     |
   | `PUBLIC_WEB_URL`      | default `https://phlux-kappa.vercel.app`    | the `url` record is the agent's public profile page: `<PUBLIC_WEB_URL>/<handle>`                                                                                                                                                                                    |
   | `ENS_LOGS_FROM_BLOCK` | (optional) mainnet block number             | where the owner → name lookup starts scanning resolver logs. Default: latest − 50k, but never before 26,566,227 (registrar roles granted)                                                                                                                           |
   | `ADMIN_TOKEN`         | long random string (`openssl rand -hex 32`) | **required** for `{dryRun:false}`: the request must send `authorization: Bearer <ADMIN_TOKEN>`. Unset → live registration is refused with `403 admin_token_required`; wrong/missing header → `401 unauthorized`. Dry runs need no token. Compared in constant time. |

4. **Verify:** run `curl -XPOST $API/v1/agents -d '{"handle":"alice","owner":"0x…"}' -H 'content-type: application/json'`. It is a dry run and returns `to`, `data` and the records. Then make the same call with `"dryRun":false` and `-H "authorization: Bearer $ADMIN_TOKEN"`, and check `GET $API/v1/agents/alice` or app.ens.domains/alice.phluxtrade.eth.

## Owner → name lookup

`findNameByOwner(owner)` (used by `GET /v1/accounts/:owner`, `GET /v1/agents/by-owner/:owner` and `/v1/buy`) works after a serverless cold start. It scans the resolver's logs, newest first, in 5k-block chunks for `TextUpdated(resource, "phlux.owner", value)` where the value equals the owner. A second event, topic `0x66fd1d4e…`, gives `(resource, node, dnsName)` and maps the resource id to the name. The name is then confirmed live: its `phlux.owner` must still equal the owner. Hits are cached in memory for 10 min and misses for 1 min.

**RPC note:** `ethereum-rpc.publicnode.com` (the default) serves logs only for roughly the last 10k blocks (~1.3 days). Older chunks are refused, and the scan skips them. For names older than that, set `RPC_URL_ETHEREUM` to an archive-capable RPC (Alchemy, Infura, …). Names registered by this instance are always found (in-memory).

## Costs (mainnet, measured with `eth_estimateGas` on 2026-12-04, 1.7 gwei, ETH ≈ $1585)

| Action                                                        | Gas  | ≈ USD                        |
| ------------------------------------------------------------- | ---- | ---------------------------- |
| One-time `grantRootRoles`                                     | 64k  | $0.17                        |
| Per agent: one `multicall` with 3 addresses + 10 text records | 906k | $2.44 (≈ $0.63 at 0.44 gwei) |

## Trade-offs

- Subnames are **records, not tokens**. The user doesn't own `alice.phluxtrade.eth`; the Phlux registrar key manages it. To give users tokens, attach an ENSv2 `UserRegistry` later (see Issuing Subnames), and the record layout stays the same.
- Root roles let the registrar key write **any** name on this resolver, including `phluxtrade.eth` itself. If that matters, deploy a second Permissioned Resolver just for agents and point the parent at it.
- `registerAgent` never overwrites a name that already has a `phlux.owner`. Updates need an owner signature (follow-up).
