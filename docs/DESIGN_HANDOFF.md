# Phlux: design handoff

> For a designer (human or Claude) working on Phlux's UI. It explains what the product is, the problem it solves, who uses it, and every screen with the data it shows.
> Hackathon: ETHGlobal Agentic Markets 2026. **Deadline Sun 6 Dec, 10:30 PM IST.** Design for a 2–4 minute demo video first, and production polish second.

---

## 1. One-line pitch

**Phlux is an AI agent that buys tokenized stocks (Google, Apple, Nvidia, Tesla) for you at the cheapest all-in price across several blockchains. You keep custody, the agent obeys limits you set, and every decision is publicly logged.**

## 2. The problem

The same stock now trades as different tokens on different blockchains: Google as `GOOGLon` (Ondo) on Ethereum, `GOOGLc` (Coinbase) on Base, `GOOGL` on Robinhood Chain, and `GOOGL` via SODAX on Hedera. For a normal person:

1. **Prices differ across venues.** In our live test of a $50 GOOGL buy, the gap between the cheapest and the most expensive venue was ~1%.
2. **The sticker price isn't the real price.** Gas fees and the cost of moving your dollars (USDC) to the right chain can erase a cheaper quote. A $0.56 gas fee on Ethereum matters on a $50 trade.
3. **Comparing is hard.** You'd need wallets on 4 chains, 4 apps and a calculator.
4. **Letting a bot trade is scary.** Who holds the money? What stops it from going rogue? How do you know why it did what it did?

## 3. What Phlux does

| Step | What happens | What the user should feel |
|---|---|---|
| **Ask** | User types "buy $50 of GOOGL" in plain English | "I just say what I want" |
| **Compare** | Agent gets live quotes from every venue on every chain, and checks them against a trusted reference price (Chainlink) | "It looked everywhere" |
| **Rank** | Ranks by **all-in price** = price + gas + cost of moving cash | "It found the real cheapest, not the fake cheapest" |
| **Check** | Policy check: within my limits? Market open? Price sane? | "It can't go rogue" |
| **Explain** | AI explains the choice in 2–3 sentences, using only real numbers | "I understand why" |
| **Execute** | Trades through **my own vault** (EVM chains) or delivers straight to my Hedera account | "My money never left my control" |
| **Log** | Every decision is written to Hedera (a public, tamper-proof log) | "I can audit it forever" |

### Trust model (important for visuals)
- **User = owner** of their vault: withdraw, pause, change limits, replace or remove the agent, approve over-limit trades.
- **Agent = trader only**: it can swap within limits, but **cannot withdraw**.
- Analogy: *a brokerage account in your name where you gave Phlux trading permission but not withdrawal permission.*

## 4. Users

1. **Primary: a crypto-curious retail investor (non-US)** who wants stock exposure on-chain, and has a wallet but isn't an expert.
2. **Secondary: other AI agents** that call Phlux's API and pay per request in crypto (x402). No UI, but the landing page can mention "Phlux is also an API for agents".
3. **Judges** watching the demo video: they must instantly see the **3 sponsor integrations** (section 8).

## 5. Screens

Today: a dark, minimal, data-dense app. Top nav: `Invest · Portfolio · Activity · Policy · Onboard` + **Connect wallet** button. Footer: *"Tokenized stocks not available to US persons. Not financial advice."* (must stay). `/` currently redirects to `/onboard`; **a real landing page is a welcome addition**.

### 5.1 Landing (new; nice to have)
- Hero: the pitch + "Try it: buy $50 of GOOGL" CTA → Invest.
- The 4-step story: Ask → Compare → Execute safely → Logged on Hedera.
- Logos/strip: Uniswap · Hedera · ENS · Chainlink · SODAX.
- "For agents: pay-per-call API" small section.

### 5.2 Invest (the hero screen of the demo) ⭐
Input: a text box ("buy $50 of GOOGL") + quick chips (GOOGL, AAPL, NVDA, TSLA) + "Get quotes".

Results, top to bottom:
1. **Intent card**: what the agent understood (`buy · $50 · GOOGL`) + badge "AI · gpt-5.5", or "rule-based" if the AI is off.
2. **Venue table**, the core visual:
   - Header: "Reference $285.01 from Chainlink · market open"
   - Columns: rank · venue · chain · issuer token · avg price · gas · cash move cost · **effective (all-in) price** · difference vs. reference in bps (green when cheaper, amber when pricier) · "why" (expandable reasons)
   - Winner row highlighted with a "best" tag
   - Collapsed "venues that failed" list (e.g. "price 2,147% off reference, thin pool?")
3. **Decision badge**: `execute` (green) · `wait` (amber, e.g. market closed / stale price) · `escalate` (amber, over your limit, needs owner approval) · `reject` (red).
4. **"Why" card**: the AI explanation, 2–3 sentences.
5. **Execute card**:
   - Hedera: "Buy on Hedera", with a Hedera account input (`0.0.12345`) → shows cost, fee, delivery, and links to HashScan.
   - EVM chains: "Execute via your vault" (currently "coming soon").
   - Over-limit: "Needs your approval" → owner signs.

Real example data (live, 4 Dec):

| # | Venue · chain | Token | Avg price | Gas | Cash move | Effective | vs ref |
|---|---|---|---|---|---|---|---|
| 1 ⭐ | Uniswap · Robinhood | robinhood GOOGL | $284.65 | $0.01 | $0.00 | **$284.70** | −12.8 bps |
| 2 | Uniswap · Base | coinbase GOOGLc | $284.87 | $0.00 | $0.00 | $284.90 | −5.1 bps |
| 3 | SODAX · Hedera | sodax GOOGL | $286.24 | $0.00 | $0.00 | $286.24 | +43 bps |
| 4 | Uniswap · Ethereum | ondo GOOGLon | $287.65 | $0.56 | $0.00 | $290.87 | +92.5 bps |

Design opportunity: make **"all-in price beats sticker price"** obvious, e.g. a small stacked bar per row (price | gas | cash move), or a callout like "Ethereum looked $X cheaper but gas made it $Y more expensive". Also show **cash-move cost** visibly: "moving $500 from Base costs $1.26".

States: empty, loading (quotes take 5–20 s, so show venues "checking…" one by one), partial failure, API down, rate limited, over $100 demo cap.

### 5.3 Portfolio
- Inputs: connected wallet (EVM) + optional Hedera account id.
- **Total value** (big number) + "priced at <time>".
- Holdings grouped by chain (Ethereum, Base, Robinhood, Hedera) with subtotals. Each row: symbol, kind tag (cash / stock / native), amount, USD value (or "—" when unpriced), explorer link.
- Per-chain error inline ("Robinhood RPC timed out").
- Nice to have: allocation donut by chain or by asset; "same stock, different chains" grouping (GOOGL total = GOOGLon + GOOGLc + GOOGL).

### 5.4 Activity (Hedera audit log) ⭐ for the Hedera prize
- Header: "Recorded on Hedera Consensus Service", the topic id `0.0.xxxx` and a HashScan link.
- Timeline, newest first. **Decision cards**: time, intent ("buy $50 GOOGL"), chosen venue/chain, decision badge, reasoning text, the quotes considered (mini table), tx links (HashScan / block explorer).
- **Ledger rows** (compact): revenue (fees earned from x402 API calls) and costs (gas).
- Empty state: "Hedera log not set up yet."
- Auto-refreshes every 15 s; show a subtle "live" dot.

### 5.5 Policy (limits and controls)
- Limits in plain English: max per trade ($100), daily cap ($500), allowed stocks (GOOGL, AAPL, NVDA, TSLA), allowed issuers (Ondo, Coinbase, Robinhood, SODAX, xStocks), max slippage (1%), quote freshness (30 s).
- Live switches: orders live on/off, ENS registration live on/off, Hedera network.
- **Two-column "You vs Agent" panel**:
  - You (owner): withdraw · pause/unpause · change limits · replace/remove agent · allow DEXs/tokens · approve over-limit trades
  - Agent: swap within limits · move cash between chains under a daily cap · **cannot withdraw**
- A big, obvious **Pause agent** button (disabled until a vault exists).

### 5.6 Onboard (create your agent) ⭐ for the ENS prize
Steps:
1. Connect wallet.
2. Choose a handle → `alice.phluxtrade.eth`, with a live availability check (available / taken).
3. Preview: the ENS name + every record that will be written. Addresses per chain (Ethereum / Base / Robinhood), Hedera account, HCS log topic, agent API endpoint, capabilities, assets.
4. Vault address, the same on every chain (coming soon).
5. "Create agent" (live registration is switched on by the operator).

Design opportunity: an **agent identity card**. The ENS name is the agent's passport: avatar, name, chains, endpoints, and a "resolvable by any ENS app" link.

## 6. Key concepts (glossary for UI copy)

| Term | Plain-English UI copy |
|---|---|
| Tokenized stock | A token that tracks a real stock's price (e.g. GOOGLc tracks Google) |
| Venue | Where the trade happens (Uniswap on a chain, or SODAX on Hedera) |
| Reference price | The "fair" price from Chainlink, used to spot bad quotes |
| Effective / all-in price | Price per share after gas and cash-move costs. **This is what we rank by.** |
| bps | 1 bps = 0.01%. Show "−12.8 bps" with a "%" tooltip, or show % directly |
| Cash move / rebalance | Moving USDC to the chain where the trade happens (bridging) |
| Vault | Your own smart contract wallet that the agent can trade from but not withdraw from |
| HCS | Hedera Consensus Service: a public, tamper-proof log |
| x402 | Pay-per-request crypto payments for the API (for other agents) |
| ENS name | `alice.phluxtrade.eth`: your agent's public identity |

Tone: calm, precise, trustworthy, like a pro trading tool explained simply. No hype or emojis in the product UI. Numbers always show their unit and source.

## 7. Current visual system (keep or evolve)

- Dark theme. `bg #0b0d10`, `panel #12151a`, `line #222831`, `muted text #8a94a3`, body text `#e6e9ee`.
- Accent green `#3ddc97` (best / execute / positive), warn amber `#f5b84b` (wait / escalate).
- Monospace (`ui-monospace / SF Mono`) for numbers, addresses, tokens and ids; sans for prose.
- Tailwind v4, Next.js 15, wagmi for wallets. Max content width ~1024 px.
- Needs: a logo/wordmark (currently `phlux.` with a green dot), chain and issuer icons, a mobile layout (the header currently overflows at 390 px), loading skeletons, a red for `reject`.

## 8. What the judges must see (sponsor prizes)

| Prize | What to make visible |
|---|---|
| **Hedera: Smartest DeFi agent** | Activity timeline backed by HCS with HashScan links; "Buy on Hedera" via SODAX; agent paid via x402 in HBAR/USDC |
| **ENS: AI agents** | Agent identity = `name.phluxtrade.eth` with rich records (endpoints, chains, Hedera topic); resolvable anywhere |
| **Uniswap** | Venue table powered by the Uniswap Trading API across Ethereum, Base and Robinhood Chain; swaps executed through the vault |

Small "Powered by" chips in context (e.g. on the venue table: "quotes via Uniswap Trading API") help judges.

## 9. Demo video flow (design for this order)

1. Landing → "Phlux finds the cheapest all-in price for tokenized stocks across chains."
2. Onboard → pick `alice` → ENS preview card.
3. Invest → "buy $50 of GOOGL" → venues appear → winner + AI explanation.
4. Show "Ethereum is cheaper on sticker but gas makes it worse".
5. Over-limit example ("buy $500") → "needs your approval".
6. Activity → the decision appears on Hedera → open HashScan.
7. Policy → "You vs Agent", Pause button.
8. Portfolio → holdings across 4 chains.

## 10. Constraints and must-haves

- Footer disclaimer must stay: *Tokenized stocks not available to US persons. Not financial advice.*
- Never show fake data as real. If the API is down, say so. A "demo data" badge exists for mock mode.
- Demo trades are capped at $100 on the free UI endpoints.
- All addresses and ids must be copyable, and link to explorers (HashScan for Hedera, Etherscan/Basescan/Robinhood explorer).
- Accessible contrast on the dark theme; color is never the only signal (add text or icons to the green/amber/red badges).

## 11. Deliverables wanted

1. Landing page.
2. Invest screen (all states: empty, loading, result, escalate, error).
3. Activity timeline.
4. Onboard plus the agent identity card.
5. Policy "You vs Agent".
6. Portfolio.
7. Mobile versions of Invest and Activity.
8. Logo/wordmark plus a chain/issuer icon set.

Live app: https://phlux-kappa.vercel.app · Agent API: https://phlux-fcm3.vercel.app (`/health`, `/.well-known/agent.json`) · Repo: github.com/Ramitphi/phlux
