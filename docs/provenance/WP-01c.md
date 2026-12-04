# WP-01c: record builder decisions in the plan docs

## What was asked
The orchestrator asked for the plan docs to be updated with the decisions the builder made during build waves 2–4 (2026-12-04): the three prizes, dropping BNB Chain, USDG on Robinhood Chain, OpenAI instead of Gemini, Hedera mainnet, `phluxtrade.eth`, the x402-paid agent API, owner escalation via `ownerExecute`, Chainlink-primary reference prices, Vercel hosting, the merge policy, and the first live GOOGL result. It also asked for the work-package board to match the real PR states.

## What the AI produced
- `README.md`: new overview, live result table, "Use Phlux as an agent (x402)", "How the agent decides", "Prizes we're submitting to", "How this was built", and a placeholder for the Uniswap file links.
- `docs/BOUNTIES.md`: the 3 prizes marked as submitting; Most Profitable Agent and Bloxchain moved to "Not submitting"; `phluxtrade.eth`; a new ≤ 4 min demo script; BNB removed.
- `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/CHAINS.md`: targeted edits (OpenAI, no BNB, USDG, `phluxtrade.eth`, x402 API subsection + diagram line, Hedera mainnet).
- `docs/WORKFLOW.md`: board statuses from `gh api .../pulls?state=all`, new rows (WP-01c, 07c, 13a, 13b, 24a, 26–29, 31).
- `docs/AI_PROVENANCE.md`: new "Who decided what" rows, Gemini row updated, BNB row marked dropped, session-log entry for waves 2–4.

## Corrections made against GitHub
The brief listed WP-29 (#26) and WP-16 (#30) as in review; both are merged. WP-20 (#32) and WP-31 (#33) have open PRs, so they are marked "in review" rather than "in progress".

## What the human decided
Every product decision recorded here (see the 2026-12-04 rows in `docs/AI_PROVENANCE.md`). The AI only wrote them down and checked PR states.

## Key files
`README.md` · `docs/PRD.md` · `docs/ARCHITECTURE.md` · `docs/CHAINS.md` · `docs/BOUNTIES.md` · `docs/WORKFLOW.md` · `docs/AI_PROVENANCE.md`
