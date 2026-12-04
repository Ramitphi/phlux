# Deploying Phlux to Vercel

Two Vercel projects from one repo: **agent** (Hono API, also the x402-paid API) and **web**
(Next.js). Merges to `main` deploy production; every PR gets a preview URL per project.

## How the agent build works

`vercel.json` runs `pnpm run vercel-build` (`scripts/vercel-build.ts`), which:

1. runs `scripts/gen-registry.ts`: scans `src/{venues,reference,api}/*` and writes
   `src/registry.generated.ts` (gitignored) with static imports. Adding a plugin is still just
   adding a folder; the generator also runs on `postinstall`, `predev`, `pretest`, `prebuild`.
2. bundles `src/vercel.ts` with esbuild into one ESM file (workspace `@phlux/config` included).
3. writes [Build Output API v3](https://vercel.com/docs/build-output-api/v3) to
   `agent/.vercel/output`: one Node 22 function (`maxDuration` 30 s), all paths routed to it.

We don't use Vercel's own Node builder: it transpiles file by file and keeps extensionless
ESM imports (`./server`), which crash at runtime (checked locally with `vercel build`).

## One-time setup (builder)

Import the repo twice (vercel.com → Add New → Project → `Ramitphi/phlux`):

| Setting                    | agent project                                                 | web project                                         |
| -------------------------- | ------------------------------------------------------------- | --------------------------------------------------- |
| Root Directory             | `agent`                                                       | `web`                                               |
| Framework Preset           | Other (from `agent/vercel.json`)                              | Next.js                                             |
| Include files outside root | on (default)                                                  | on (default)                                        |
| Install Command            | from `vercel.json`: `cd .. && pnpm install --frozen-lockfile` | override: `cd .. && pnpm install --frozen-lockfile` |
| Build Command              | from `vercel.json`: `pnpm run vercel-build`                   | default (`next build`)                              |
| Output Directory           | leave empty (Build Output API)                                | default                                             |
| Node.js Version            | 22.x                                                          | 22.x                                                |
| Production Branch          | `main`                                                        | `main`                                              |

Settings → Git: optionally enable "Skip deployments when there are no changes to the root
directory or its dependencies", so web-only PRs don't redeploy the agent.

**Web notes** (for the web session): `@phlux/config` ships TS source, so `next.config` needs
`transpilePackages: ['@phlux/config']`. Point the web app's agent base-URL env var at the agent
project's URL (production URL for Production, preview URL or production URL for Preview).

**Deployment Protection:** previews are behind Vercel Authentication by default. To let other
agents (or `curl`) hit a preview, disable it for previews or use a Protection Bypass secret.

## Environment variables (agent project)

Set under Settings → Environment Variables (Production + Preview). There is **no network
proxy on Vercel**: the Uniswap and Gemini keys must be real values there.

| Variable                                                                                    | Needed from step             | Notes                              |
| ------------------------------------------------------------------------------------------- | ---------------------------- | ---------------------------------- |
| —                                                                                           | 1. `GET /health`             | boots with nothing set             |
| `LOG_LEVEL`                                                                                 | optional                     | default `info`                     |
| `HEDERA_NETWORK`                                                                            | 2. `/.well-known/agent.json` | `testnet` until mainnet is decided |
| `X402_PAYTO_HEDERA_ACCOUNT`                                                                 | 3. paid `/v1/quote`          | receives x402 payments             |
| `UNISWAP_API_KEY`                                                                           | 3. paid `/v1/quote`          | real key (no proxy)                |
| `RPC_URL_ETHEREUM`, `RPC_URL_BASE`, `RPC_URL_ROBINHOOD`, `RPC_URL_HEDERA`, `RPC_URL_SOLANA` | 3. (optional)                | defaults from `@phlux/config`      |
| `PYTH_API_KEY`                                                                              | 3. (optional)                | unset → Pyth reports unavailable   |
| `HEDERA_ACCOUNT_ID`, `HEDERA_PRIVATE_KEY`                                                   | 4. HCS decision log          | ECDSA key, mark Sensitive          |
| `GEMINI_API_KEY`                                                                            | 5. planner                   | real key (no proxy)                |
| `AGENT_PRIVATE_KEY`                                                                         | 6. executor                  | vault agent signer, mark Sensitive |

`PORT` is ignored on Vercel. Each later step also needs the earlier ones. Step names follow the
verification order: `/health` → `/.well-known/agent.json` → paid `/v1/quote` → HCS → planner → executor.

## Verify a deployment

```bash
curl -s https://<agent-deployment>/health     # {"ok":true,"service":"phlux-agent",...}
```

Locally, without a Vercel login:

```bash
pnpm --filter @phlux/agent vercel-build
node -e "import('./agent/.vercel/output/functions/index.func/index.mjs').then(m =>
  require('http').createServer(m.default).listen(3001))" &
curl -s localhost:3001/health
```

## Hedera / HCS on Vercel

The bundled `@hashgraph/sdk` loads and builds a testnet client (checked locally). Submitting
HCS messages needs outbound gRPC to Hedera consensus nodes (ports 50211/50212). Vercel Node
functions allow outbound TCP, but **verify after the first deploy** with a real
`TopicMessageSubmitTransaction`. Functions are short-lived: create the client per request (or
reuse a module-level one while warm), and read topics through the mirror-node REST API instead of
streaming subscriptions.

## Scheduled jobs (later, not configured yet)

Use Vercel Cron. Because we emit Build Output API, crons belong in the `config.json` that
`scripts/vercel-build.ts` writes (not `vercel.json`):

```ts
{ version: 3, routes: [...], crons: [{ path: '/v1/cron/rebalance', schedule: '0 */6 * * *' }] }
```

Vercel calls the path with `GET` and `Authorization: Bearer $CRON_SECRET`; set `CRON_SECRET`
and check it in the route. Hobby plans allow daily crons only; each run is bound by `maxDuration`.
