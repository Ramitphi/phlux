# Deploying Phlux to Vercel

Two Vercel projects, Git-linked to `Ramitphi/phlux`. Production deploys from `main`, and every PR gets a preview.

| Project                          | Root Directory | Framework | Node | Status                              |
| -------------------------------- | -------------- | --------- | ---- | ----------------------------------- |
| `phlux` (web)                    | `web`          | Next.js   | 22.x | configured                          |
| `phlux-agent` (agent API + x402) | `agent`        | Other     | 22.x | builder creates it in the dashboard |

Vercel installs from the repo root (pnpm workspace) when Root Directory is a subfolder. Keep
"Include files outside the Root Directory" on. For `phlux-agent`, leave Build and Output settings at their defaults:
`agent/vercel.json` sets them.

## How the agent build works

`pnpm run vercel-build` (`scripts/vercel-build.ts`):

1. runs `scripts/gen-registry.ts`, which writes the gitignored `src/registry.generated.ts` (static imports of
   `src/{venues,reference,api}/*`). Adding a plugin is still just adding a folder.
2. bundles `src/vercel.ts` with esbuild (including `@phlux/config`) into one ESM file.
3. writes [Build Output API v3](https://vercel.com/docs/build-output-api/v3) to `agent/.vercel/output`:
   one function, Node.js runtime `nodejs22.x`, `maxDuration` 60 s (the Hobby cap), every path routed to the Hono app.

Vercel's own Node builder is not used. It keeps extensionless ESM imports, which crash at runtime.

## Environment variables (`phlux-agent`)

There is no network proxy on Vercel, so the Uniswap and OpenAI keys must be real values. Each step also needs
the variables from the steps before it.

| Step                         | Variables                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| 1. `GET /health`             | none (`LOG_LEVEL` optional, `PORT` ignored)                                          |
| 2. `/.well-known/agent.json` | `HEDERA_NETWORK` (default `mainnet`; `testnet` for free test HBAR)                    |
| 3. paid `/v1/quote`          | `X402_PAYTO_HEDERA_ACCOUNT`, `UNISWAP_API_KEY`; optional `RPC_URL_*`, `PYTH_API_KEY` |
| 4. HCS decision log          | `HEDERA_ACCOUNT_ID`, `HEDERA_PRIVATE_KEY` (Sensitive)                                |
| 5. planner + paid `/v1/ask`  | `OPENAI_API_KEY`; optional `OPENAI_MODEL` (default `gpt-5.5`), `X402_ASK_PRICE_USD`  |
| 6. executor                  | `AGENT_PRIVATE_KEY` (Sensitive)                                                      |

Previews sit behind Vercel Authentication by default. To let other agents or `curl` reach them, turn that
off for previews or use a Protection Bypass secret.

## Verify

```bash
curl -s https://<phlux-agent-deployment>/health   # {"ok":true,"service":"phlux-agent",...}
# local, no login:
pnpm --filter @phlux/agent vercel-build
node -e "import('./agent/.vercel/output/functions/index.func/index.mjs').then(m=>require('http').createServer(m.default).listen(3001))" &
curl -s localhost:3001/health
```

## Notes

- **HCS:** the bundled `@hashgraph/sdk` loads. HCS submits need outbound gRPC (ports 50211/50212), so
  check them after the first deploy. Read topics through the mirror-node REST API, not streaming subscriptions.
- **Crons (not added yet):** use Vercel Cron, added as `crons: [{ path, schedule }]` in the `config.json` that
  `scripts/vercel-build.ts` writes (not `vercel.json`). Protect the route with `CRON_SECRET`.
- **Web (`phlux`):** `@phlux/config` ships TS source, so `next.config` needs `transpilePackages: ['@phlux/config']`.
