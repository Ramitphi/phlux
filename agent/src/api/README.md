# api

x402-paid HTTP API (`hono`, `@x402/hono`). One folder per route group; `<name>/index.ts` exports `route: ApiRoute` (`{ basePath, app }`) and is auto-mounted by `src/server.ts`.
