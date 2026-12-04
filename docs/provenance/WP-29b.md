# WP-29b: free quote preview

- **Asked:** a free `GET /v1/preview/quote` running the same pipeline so the builder and the web app can see live quotes without paying; capped at $100, never logs to HCS, per-IP rate limit, `PREVIEW_ENABLED=false` kill switch, listed in the agent card.
- **AI produced:** `agent/src/api/preview/` (route + fixed-window in-memory rate limiter, 10/min/IP), agent-card skill entry (price 0), tests, live check (GOOGL $50 → `preview: true`, `source: live`, `hcs.status: skipped`).
- **AI decisions to review:** the preview has its own query schema, because importing `../quote` cycles through the generated registry. `?vault` isn't accepted. The rate limit is per instance and resets on cold start, which is acceptable for a demo.
- **Human decided:** scope set by the orchestrator plan.
