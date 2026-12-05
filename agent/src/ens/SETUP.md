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

   | Var                             | Value                                       | Notes                                                                                                                 |
   | ------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
   | `ENS_PARENT`                    | `phluxtrade.eth`                            | default                                                                                                               |
   | `ENS_RESOLVER`                  | (optional)                                  | Default: discovered via ENS from `ENS_PARENT`                                                                         |
   | `RPC_URL_ETHEREUM`              | mainnet RPC                                 | optional; defaults from `@phlux/config`                                                                               |
   | `AGENT_PRIVATE_KEY`             | registrar key from step 1                   | already in `agent/.env.example`                                                                                       |
   | `ENS_REGISTER_LIVE`             | `true`                                      | **only** when you want `POST /v1/agents {dryRun:false}` to broadcast. Otherwise owner-signed calls get `403 live_off` |
   | `ENS_MAX_REGISTRATIONS_PER_DAY` | default `10`                                | global daily cap on owner-signed live registrations (gas guard)                                                       |
   | `PUBLIC_BASE_URL`               | e.g. `https://<agent>.vercel.app`           | used for the card / endpoint records. Unset → built from `x-forwarded-proto` + host, so Vercel gives `https://`       |
   | `ADMIN_TOKEN`                   | long random string (`openssl rand -hex 32`) | operator path for `{dryRun:false}`: `authorization: Bearer <ADMIN_TOKEN>`, no rate limits. Compared in constant time. |

   **Who can register live (`dryRun:false`)**

   - **Website users sign.** The body carries `auth` = OwnerAuth `{ owner, message, signature }`: an EIP-191 signature by `owner` over the Phlux account message with `action: register` (same format as the accounts API, see `agent/src/accounts/auth.ts`). `auth.owner` must equal `owner` (else `401 owner_mismatch`). The timestamp must be within 5 minutes and the nonce is single-use (`401 expired` / `401 replayed`). Gas guard: one live registration per owner per UTC day and `ENS_MAX_REGISTRATIONS_PER_DAY` overall (`429 rate_limited`). The counters are in memory, per instance.
   - **Operators use the admin bearer**, which bypasses both limits.
   - With neither: `403 admin_token_required` if `ADMIN_TOKEN` is unset, otherwise `401 unauthorized`. A name that already has `phlux.owner` returns `409 name_taken` and does not use up the owner's daily slot.
   - Live response: `{ status: 'sent', txHash, txUrl, name, ensUrl, records }`.
   - Records: when `addresses` is omitted, `base`, `robinhood` and `arbitrum` point to the owner's PhluxVault (`predictVault(owner)`, which is the same address on every chain, even before deployment), and `ethereum` points to the owner. This applies to dry runs too.

4. **Verify:** run `curl -XPOST $API/v1/agents -d '{"handle":"alice","owner":"0x…"}' -H 'content-type: application/json'`. It is a dry run and returns `to`, `data` and the records. Then make the same call with `"dryRun":false` and either `-H "authorization: Bearer $ADMIN_TOKEN"` or an `auth` signature, and check `GET $API/v1/agents/alice` or app.ens.domains/alice.phluxtrade.eth.

## Costs (mainnet, measured with `eth_estimateGas` on 2026-12-04, 1.7 gwei, ETH ≈ $1585)

| Action                                                        | Gas  | ≈ USD                        |
| ------------------------------------------------------------- | ---- | ---------------------------- |
| One-time `grantRootRoles`                                     | 64k  | $0.17                        |
| Per agent: one `multicall` with 3 addresses + 10 text records | 906k | $2.44 (≈ $0.63 at 0.44 gwei) |

## Trade-offs

- Subnames are **records, not tokens**. The user doesn't own `alice.phluxtrade.eth`; the Phlux registrar key manages it. To give users tokens, attach an ENSv2 `UserRegistry` later (see Issuing Subnames), and the record layout stays the same.
- Root roles let the registrar key write **any** name on this resolver, including `phluxtrade.eth` itself. If that matters, deploy a second Permissioned Resolver just for agents and point the parent at it.
- `registerAgent` never overwrites a name that already has a `phlux.owner`. Updates need an owner signature (follow-up).
