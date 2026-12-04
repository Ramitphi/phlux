# WP-24a: Vercel deploy for the agent API

- **Asked (orchestrator brief):** host the agent's Hono API on Vercel (auto-deploy on `main`, a
  preview per PR); replace runtime folder scanning in `registry.ts` with build-time codegen
  (`scripts/gen-registry.ts` → gitignored `src/registry.generated.ts`) while keeping "add a
  folder" plugins; a Vercel entry on the Node runtime; `vercel.json`; `agent/DEPLOY.md` with
  setup for both projects (agent + web), an env var table, HCS and cron notes. No deployments.
- **AI produced:** `agent/scripts/gen-registry.ts`, `agent/scripts/vercel-build.ts`,
  `agent/src/vercel.ts`, `agent/vercel.json`, `agent/.gitignore`, `agent/DEPLOY.md`, registry
  changes (`collect()` + generated default roots; runtime `discover()` kept for explicit roots),
  tests (generated registry from fixtures, Vercel entry `/health`), package scripts.
- **Decisions:**
  - First tried the brief's `api/[[...route]].ts` + `hono/vercel` and Vercel's Hono preset.
    Running a local `vercel build` showed both transpile file by file and keep extensionless
    ESM imports, so `ERR_MODULE_NOT_FOUND` at runtime. Switched to bundling with esbuild and
    emitting Build Output API v3 ourselves. A local `vercel build` accepts the output, and the
    bundle serves `/health` standalone.
  - Added `esbuild` as a devDependency (unavoidable for the above; already in the lockfile via tsx).
  - Node `(req, res)` handler via `@hono/node-server`'s `getRequestListener` (v2 dropped its
    `/vercel` export); `hono/vercel` targets the Web signature.
  - Generator runs on `postinstall` too, so a fresh clone typechecks after `pnpm install`.
- **Human:** pending review/merge.
