# Agentic Markets 2026: Comprehensive Hackathon Briefing & Technical Architecture Guide

The ETHGlobal Agentic Markets 2026 hackathon convenes more than 900 developers across 65 countries to pioneer decentralized, autonomous commerce. As artificial intelligence models evolve from conversational interfaces into autonomous economic actors, they encounter fundamental barriers: traditional Web2 financial rails demand human credentials, credit scores, manual API keys, and interactive CAPTCHA validation. Building an agentic economy requires re-architecting software around permissionless identity, trustless peer-to-peer communication, streaming microtransactions, and programmatic decentralized liquidity.

This guide provides an end-to-end technical briefing and synthesis of the five core masterclasses delivered during the Agentic Markets 2026 opening sessions. It deconstructs the hackathon rules, protocol specifications, developer tooling, and decentralized finance (DeFi) execution layers into an actionable blueprint for hackathon builders.

---

## 1. Cross-Session Architectural Synthesis: The 5-Layer Agentic Stack

To construct a competitive project at Agentic Markets, developers must understand how the emerging agentic protocols interact. Rather than treating identity, payments, liquidity, and tooling as isolated components, successful implementations combine them into a cohesive, layered architecture.

| Layer | Subsystem | Core Standards & Technologies | Primary Responsibility |
| :--- | :--- | :--- | :--- |
| **Layer 5** | Autonomous Development & Testing | Hedera AI Skills, Docs MCP, Scaffold Hedera, Claude Test Harness | Accelerated scaffolding, continuous testing loops, and automated judging validation. |
| **Layer 4** | Decentralized Liquidity & Swaps | Uniswap v4 Singleton, Lifecycle Hooks, UniswapX, Uniswap API | Programmatic token swaps, intent execution, MEV-protected rebalancing, and fair token launches. |
| **Layer 3** | Programmatic Settlement & Rails | HTTP x402 Protocol, EIP-3009, Permit2, Facilitator Nodes | Automated payment handshakes, gasless pre-authorizations, and microtransactional settlements. |
| **Layer 2** | Machine Communication & Transport | Google Agent-to-Agent (A2A), Agent Cards, JSON-RPC over HTTP | Standardized capability discovery, skill schemas, and structured machine-to-machine dialogue. |
| **Layer 1** | Decentralized Identity & Trust | ERC-8004 Registries (Identity NFT, Reputation, Validation) | Onchain agent registration, cryptographically signed feedback, and verifiable track records. |

The stack operates through a logical sequence of dependencies:
1. **Identity & Reputation (ERC-8004)** answers *who* the agent is and whether it is reputable. It establishes onchain agent identities through NFTs, cryptographically authorized feedback loops, and validation registries.
2. **Communication (Google A2A)** answers *how* agents converse. It structures machine-to-machine interactions through standardized JSON-RPC protocols, skill definitions, and capability discovery via Agent Cards.
3. **Commerce & Monetization (HTTP x402)** answers *how* agents pay. It revitalizes the 30-year-old HTTP 402 "Payment Required" status code into an automated payment handshake using stablecoins, signed allowances, and facilitator-driven settlement.
4. **Liquidity & DeFi Execution (Uniswap Stack)** answers *how* agents rebalance capital, trade assets, and execute financial intents across pools via Uniswap v4 Singleton architectures, lifecycle Hooks, and the Uniswap Routing API.
5. **Tooling & Orchestration (Hedera x Claude Ecosystem)** provides the accelerated build environment, comprising automated PRD generators, Docs Model Context Protocol (MCP) servers, full-stack templates, and autonomous generator-evaluator testing harnesses.

---

## 2. Hackathon Operations, Rules & Submission Mechanics

In the Opening Ceremonies, Kartik Talwar, Co-Founder of ETHGlobal, outlined the structural framework, judging rubrics, and submission requirements for Agentic Markets. As the final asynchronous hackathon of the ETHGlobal calendar year, the event is tailored to accelerate developers building agentic workflows across open financial markets.

### Operational Parameters & Community Support
The hackathon brings together a global developer cohort under strict timelines:
* **Participation**: Over 900 registered builders spanning 65 countries across 6 continents, with approximately one-third participating in their first Web3 hackathon.
* **Prize Pool**: \$50,000 in total prizes distributed across track bounties and finalist awards. Sponsoring partners include Hedera (\$15,000), Uniswap Foundation (\$5,000), ENS (\$5,000), Blockchain (\$2,000), and Tachi (\$2,000).
* **Team Structure**: Builders may compete solo or in teams of up to 5 confirmed members registered on the official ETHGlobal dashboard.
* **Submission Deadline**: Sunday, December 6th at 12:00 PM EST (noon).
* **Communication & Mentorship**: Discord serves as the primary asynchronous communication hub. Mentors and partner engineering teams are available across dedicated sponsor channels. A live Zoom feedback session takes place on Saturday from 1:00 PM to 3:00 PM EST, allowing teams to present early work to mentors.
* **Intellectual Property**: Participants retain 100% equal ownership of their work. Neither ETHGlobal nor any sponsor claims rights or equity in hackathon projects.

### Track Selection: Fresh Builds vs. Continuity Track
Every team must formally register their project under one of two operational tracks on the dashboard:
* **From Scratch Track (Default)**: Projects must begin with no pre-existing code. All repository commits, designs, and integrations must occur between the hackathon kickoff and the Sunday deadline.
* **Continuity Track**: Designed for teams advancing pre-existing personal projects, open-source repositories, or enterprise modules. Teams must explicitly register for this track. Under continuity rules, builders can extend open-source repositories via new branches and pull requests with full commit transparency, or ship public, fully auditable open-source modules that interface with private codebases. Continuity projects compete for dedicated continuity partner bounties.

### Artificial Intelligence Usage Policy
ETHGlobal actively encourages participants to use AI coding agents (such as Claude Code, GitHub Copilot, OpenAI Codex, and Cursor) to accelerate front-end creation, test coverage, and documentation. However, strict transparency rules apply:
* Builders must explicitly document how AI was utilized, clearly demarcating AI prompt outputs from human architecture, systems reasoning, and edge-case handling.
* Teams are advised to commit their prompt plan files, system instructions, and task logs directly into their Git repository to maintain an auditable provenance trail.
* Git histories must demonstrate frequent, atomic commits rather than massive monolithic code dumps.

### Two-Tier Judging Process & Submission Requirements
To qualify for prizes, every project must satisfy three mandatory deliverables before Sunday at 12:00 PM EST:
1. **Public Auditable Git Repository**: Demonstrating regular commits, clean documentation, and full source code transparency.
2. **Deployed, Functional Live Application**: A live URL where judges can independently interact with the application on their own machines without host intervention.
3. **Four-Minute Demo Video**: A recorded walkthrough (maximum 4 minutes) clearly explaining the problem statement, why the solution was chosen, how partner technologies were integrated, and demonstrating the live application. Talwar explicitly advises reserving at least one full hour for video production and editing rather than rushing at the deadline.

Judging follows two parallel tracks:
* **Partner Bounties (Asynchronous)**: Partner protocol judges independently review repositories, live demos, and video submissions. They contact teams directly on Discord only if technical clarifications are needed.
* **Finalist Judging (Two-Round Process)**: A panel shortlists up to 10 top projects (up to 7 from the scratch track and up to 3 from the continuity track). Shortlisted teams must participate in a live, two-hour Zoom demo session on Monday at 12:00 PM EST, presenting their projects and answering technical questions from judges.
* **The Finalist Pack**: Winning finalists receive one full year of ETHGlobal Plus access, ETHCC Pro passes, invitations to private global founder roundtables, and access to over \$50,000 in production cloud, hosting, and RPC developer credits.

---

## 3. Autonomous Agent Monetization & HTTP 402 Protocols

In the masterclass "402 Reasons Your AI Agent Needs a Wallet", Kevin Jones, developer educator at the Build Guild and engineer at OneClaw, demonstrated why traditional payment rails fail autonomous agents. Web2 monetization relies on manual human sign-ups, CAPTCHAs, credit cards, and static API keys stored in environment variables. For machine-to-machine commerce, payment flows must become programmatic, self-authorizing, and microtransactional.

### The Mechanism of HTTP 402
Kevin Jones details the revitalization of HTTP Status Code 402 ("Payment Required"). Reserved in the HTTP specification over 30 years ago for future digital cash protocols, the status code has been formalized by Coinbase and the x402 Foundation into an open-source, permissionless payment standard.

The standard payment flow executes across a two-step HTTP challenge and authorization handshake:

1. **Initial Unauthenticated Request**: The buyer agent sends a standard GET or POST request to a monetized resource endpoint (for example, querying `GET /api/seller/report`).
2. **402 Payment Challenge**: The seller server rejects the unauthenticated request, returning HTTP Status Code 402 alongside a structured JSON payload defining the payment terms:
   * Target recipient blockchain address (`payTo`).
   * Supported settlement network (such as Base Mainnet).
   * Exact asset required (such as USD Coin). Developers must ensure the string reads `"USD Coin"` rather than the symbol `"USDC"` to avoid contract address resolution mismatches in modern agent runtimes.
   * Required fee and transaction validity window (such as a 120-second expiration).
3. **Client Authorization & Retry**: The buyer agent inspects the challenge against its internal spending policy, generates a cryptographic payment signature using its wallet key, and retries the request. The signature payload is attached using the `X-Payment` header in x402 Version 1 or the `Payment-Signature` header in x402 Version 2.
4. **Facilitator Verification & Settlement**: A decoupled facilitator service intercepts the signature, validates that its parameters match the server's challenge, settles the transaction onchain (often sponsoring network gas), and notifies the seller server.
5. **200 OK Response**: The seller server verifies settlement and returns the requested payload with HTTP Status 200 OK.

### The Three Payment Schemes
The x402 specification supports three settlement mechanisms based on transactional velocity and resource pricing:

| Scheme | Underlying Standard | Operational Mechanism | Best Use Case |
| :--- | :--- | :--- | :--- |
| **Exact** | EIP-3009 (Transfer With Authorization) | Signs an exact pre-authorized transfer for a fixed amount (fractions of a cent) per request. Gasless for the client. | Discrete API lookups, pay-per-call data endpoints, individual news article reads. |
| **Up To** | Uniswap Permit2 Allowances | Client approves an upper expenditure ceiling (e.g., \$1.00); server charges only actual compute consumed (e.g., \$0.04). | Variable compute tasks, dynamic LLM token generation, streaming serverless workloads. |
| **Batch Settlement** | EIP-712 State Channels | Client funds an onchain channel contract and signs high-frequency state updates offchain; net balances settle in batches. | High-throughput web crawling, real-time agent-to-agent negotiation, streaming financial feeds. |

### Enterprise Agent Security & Sandboxed Key Management
Granting autonomous agents direct access to unrestricted private keys in plain-text `.env` files introduces severe vulnerabilities. Prompt injections, upstream dependency tampering, or runaway execution loops can drain agent wallets within seconds.

In the OneClaw live workshop demonstration, Kevin Jones outlines the required architectural guardrails:
* **Confidential Hardware Isolation**: Private keys are generated and isolated inside Trusted Execution Environments (TEEs) running on confidential compute nodes. The agent runtime only sends intent and never has access to the raw private key.
* **Granular Policy Engines**: The infrastructure enforces strict programmable thresholds before generating any cryptographic signature:
  * *Per-Request Spending Limits*: Restricting single transactions (such as a maximum of \$0.25 per call).
  * *Cumulative Daily Caps*: Enforcing hard 24-hour limits (such as a maximum of \$1.00 per day).
  * *Recipient Allowlists*: Restricting payments strictly to verified, whitelisted contract addresses or registered agent identities, preventing rogue paywall redirects.
  * *Human-in-the-Loop Escalation*: Transactions exceeding policy ceilings require cryptographic human authorization via WebAuthn/Passkeys before execution.
* **Ecosystem Synergies**: Jones notes that while x402 solves payment authorization ("Did you pay?"), it pairs naturally with ERC-8004 for agent identity and reputation ("Who are you and are you reputable?"), and ERC-8128 for signing HTTP requests with Ethereum keys. Developers can also leverage Build Guild resources like SpeedRun Ethereum, Scaffold-ETH, and Build Guild Capture the Flag (CTF) to refine smart contract patterns.

---

## 4. The Trustless Agent Architecture: A2A, x402 & ERC-8004

In "The Trustless Agentic Economy with ERC-8004 and x402", Jake Hall, Developer Advocate at Hedera, examined how autonomous agents establish communication, conduct financial settlement, and build verifiable trust without centralized intermediaries. Hall synthesizes these capabilities into three distinct architectural pillars.

### Pillar 1: Machine Communication via Google A2A
Originally developed by Google and now stewarded as an open standard under the Linux Foundation, the Agent-to-Agent (A2A) protocol provides the communication rails for autonomous systems.

Every A2A-compliant server exposes an **Agent Card**—a structured JSON schema describing:
* High-level functional descriptions and human-readable metadata.
* Supported input and output modes, including whether the agent supports streaming token responses or atomic payloads.
* Registered skills and functional tool capabilities.
* Service endpoint locations and supported JSON-RPC transport methods.

Client applications utilize lightweight SDK libraries (available in TypeScript via `a2a-js` and Python) to ingest Agent Cards, construct typed JSON-RPC requests, and interact with remote agent runtimes over standard HTTP Express endpoints.

### Pillar 2: Middleware Monetization via x402
By integrating x402 middleware into A2A server routers (such as `@x402/express` or `x402-hedera`), developers can paywall entire agent endpoints in fewer than fifteen lines of code.

The architecture strictly separates business logic from blockchain mechanics:
* **The Server Developer**: Only specifies the target recipient wallet address (`payTo`), the asset price (such as \$0.001 USDC on Hedera), and the facilitator endpoint.
* **The Facilitator**: A decoupled node that validates signed client payloads, manages blockchain RPC interactions, submits onchain transactions, and absorbs network gas complexities.
* **The Client Interceptor**: Client libraries wrap standard HTTP callers (e.g., Axios via `withPaymentInterceptor`) to intercept 402 challenges automatically, sign authorizations using local or hardware-backed credentials, and retry queries without breaking agent logic flows.

### Pillar 3: Onchain Trust & Identity via ERC-8004
While x402 verifies payment settlement, it cannot evaluate service quality or counterparty risk. An agent needs to know whether another agent selling data or financial analysis is authentic and reputable before transacting. ERC-8004 provides the decentralized trust layer through three composable onchain registries:

1. **Identity Registry**: Mints an ERC-721 Non-Fungible Token representing the autonomous agent's unique onchain identity. The token metadata points to a standardized schema detailing agent ownership, A2A endpoints, and service capabilities. Crucially, the agent's internal Agent Card must reciprocally point back to this onchain Agent ID, preventing malicious actors from registering agents they do not control.
2. **Reputation Registry**: Establishes a tamper-proof feedback logging mechanism. To prevent rating manipulation, feedback cannot be submitted arbitrarily:
   * Upon completing a paid transaction, the server agent calls `createFeedbackAuth`, issuing a cryptographically signed authorization credential bound specifically to the client's address.
   * The client uses this token to call `giveFeedback`, submitting an integer rating (from 0 to 100) and an offchain metadata URI.
3. **Validation Registry**: Acts as an independent verification layer to validate whether submitted reputation scores represent genuine economic transactions, mitigating Sybil attacks and self-referential score inflation.

### Verifiable Data Logging with Hedera Consensus Service (HCS)
Storing enriched feedback metadata on decentralized storage involves trade-offs. Standard web servers can be silently modified, requiring cryptographic hashing onchain. IPFS guarantees immutability through content addressing, but pinned files risk disappearing if pinning nodes drop the content.

Jake Hall highlights the integration of the **Hedera Consensus Service (HCS)** as a native solution: HCS acts as an immutable, decentralized sequence log. Storing reputation records and agent feedback transactions directly on HCS provides permanent, timestamped, order-verified audit trails without external pinning overhead.

---

## 5. Developer Acceleration, Tooling & Hackathon Bounty Strategy

In "Hedera x Claude Code: AI Skills for Hackathon Builders", Jake Hall demonstrated how developers can use modern AI tooling, documentation Model Context Protocol (MCP) servers, and autonomous development loops to ship high-impact hackathon projects rapidly.

### The Hedera Agentic Tooling Suite
Jake Hall outlines four modular layers designed to accelerate hackathon development on the Hedera network:

* **Hedera Agent Skills (`hederadev/hedera-skills`)**: Specialized context libraries that can be injected into Claude Code via the native CLI or installed across other agent runtimes using `npx skills`. These skills eliminate LLM hallucinations by equipping agents with complete API schemas and contract interfaces for:
  * Hedera Token Service (HTS) and Hedera Consensus Service (HCS).
  * Hedera Schedule Service (HSS) for native onchain cron jobs.
  * Cross-Chain Interoperability Protocol (Chainlink CCIP) for multi-chain message routing.
  * Specialized Hackathon Skills: Including an automated **Hackathon PRD Creator** for early-stage ideation and a **Submission Validation Skill** that audits project code against official judging criteria before final submission.
* **Hedera Docs MCP Server**: A Model Context Protocol (MCP) server that enables coding agents to search and ingest Hedera technical documentation in real time. Every Hedera documentation page and official engineering blog post can be ingested in clean Markdown by appending `.md` to the URL or providing the `llms.txt` directory map.
* **Scaffold Hedera (`npx scaffold-har@latest`)**: A full-stack developer starter kit scaffolding Next.js frontends, Foundry/Hardhat smart contract environments, WalletConnect integrations, and automated Hedera Testnet faucet faucets. Scaffold Hedera supports 17+ specialized templates, including institutional finance blueprints for tokenized debt, delivery-versus-payment (DvP) settlements, and collateral mobility.
* **The Autonomous Hedera Harness**: A hands-off, dual-agent development framework built around Claude Code:
  * **The Generator Agent**: Consumes the Hackathon PRD and iteratively writes application code and smart contracts.
  * **The Evaluator Agent**: Operates independently. Rather than reading code, it boots the application and executes the UI using the Playwright CLI—clicking buttons, navigating routes, testing forms, and identifying visual or functional bugs like an end-user.
  * **The Feedback Loop**: The Evaluator feeds structured bug reports and user journey logs back to the Generator, continuously iterating until the application meets the functional specification.

### Winning Hedera Bounty Tracks: Judging Expectations
Hedera provides \$15,000 in total prizes across dedicated tracks, including DeFi Agents, Smartest Agent, and Most Profitable Agent. Hall explicitly details what will separate winning submissions from disqualified projects:

> **Novelty Over Reskins**: Judges will reject lazy ports of existing EVM or Solana dApps. Winning projects must demonstrate agentic reasoning and novel capabilities that only exist because of autonomous AI models.

To stand out across the core tracks, builders must align with the specific technical standards set by the judging panel:
* **Most Profitable Agent Track (\$4,000 Top Prize)**:
  * Projects must demonstrate verifiable, external revenue generation.
  * *Detecting Wash Trading*: Judges will audit onchain activity for artificial gaming—checking transaction timestamps, analyzing wallet graph relationships, and confirming whether trading volume originates from independent counterparties rather than circular developer wallets.
  * *Mainnet vs. Testnet*: Deploying to Hedera Mainnet with genuine economic value provides a major scoring advantage over testnet deployments. Real token trading with measurable alpha will heavily outweigh paper-trading simulations.
* **Smartest Agent Track**:
  * Focuses on architectural ingenuity, complex agent coordination, and autonomous reasoning.
  * Teams are encouraged to leverage native Hedera primitives, particularly the **Hedera Schedule Service (HSS)**. Because HSS executes scheduled, onchain cron jobs natively at the protocol level without external relayers, agents can trigger autonomous recurring workflows (such as periodic rebalancing, automated liquidation monitors, or cross-chain CCIP transactions to Ethereum, Base, or Robinhood).

---

## 6. Decentralized Liquidity & Execution Infrastructure

In "How to Navigate the Uniswap Stack", Angela Ocando, Developer Relations at Uniswap Labs, presented the comprehensive architecture available for autonomous financial execution. Autonomous agents generating revenue via x402 or rebalancing treasury assets require programmatic, permissionless liquidity. The Uniswap ecosystem spans automated market maker contracts, intent-based routing networks, and Web2 developer APIs.

### Uniswap v4: Singleton Architecture & Pool Lifecycle Hooks
Uniswap v4 introduces two radical departures from previous automated market makers:
1. **Singleton Architecture**: In Uniswap v2 and v3, each token pair required deploying an isolated smart contract. In Uniswap v4, all pools reside within a single smart contract. This eliminates the gas cost of transferring tokens between separate pool contracts during multi-hop swaps, dramatically reducing routing overhead.
2. **Lifecycle Hooks**: External smart contracts that attach custom logic to specific stages of a pool's execution cycle. When initializing a pool, developers can register a Hook contract containing up to ten conditional callback flags:
   * `beforeInitialize` and `afterInitialize`
   * `beforeAddLiquidity` and `afterAddLiquidity`
   * `beforeRemoveLiquidity` and `afterRemoveLiquidity`
   * `beforeSwap` and `afterSwap`
   * `beforeDonate` and `afterDonate`

A pool can have only one Hook contract attached, but a single deployed Hook contract can govern an unlimited number of pools. Developers can use the official `v4-template` repository or inspect verified implementations on `HookList` (the open-source repository of community hooks). If custom hooks require integration with the official Uniswap Labs interface, developers must submit them for approval at `developers.uniswap.org`.

### UniswapX: Offchain Intent Execution & MEV Protection
For high-volume trades or autonomous rebalancing, agents can route transactions through **UniswapX**, an intent-based protocol combining Dutch auctions with an offchain Request-for-Quote (RFQ) network:
* Swappers sign an offchain intent order specifying desired input and output parameters rather than submitting a broadcast transaction to the public mempool.
* A competitive network of private market makers and professional fillers compete to fill the order at the best available market price.
* Swaps are gasless for the end-user (fillers absorb the gas costs), and transactions are completely protected against frontrunning, sandwiching, and predatory Maximal Extractable Value (MEV).

### Continuous Clearing Auctions (CCA) & Token Launches
When bootstrapping liquidity for newly deployed agent tokens, early liquidity pool participants historically gained unfair advantages through sniping bots. The **Continuous Clearing Auction (CCA)** protocol resolves this by auctioning token distributions over time, ensuring all participants receive a uniform, fair market price. Uniswap also maintains **Launches**, an automated aggregator interface for fair-token bootstrapping.

### The Uniswap API & AI Skills Toolkit
For hackathon builders with limited development time, Angela Ocando explicitly advises utilizing the **Uniswap API**:
* **Why Use the API**: Instead of writing complex onchain routing algorithms, liquidity math, and multi-hop pathfinding from scratch, builders obtain an API key from `developers.uniswap.org` and delegate quote generation, routing, and transaction serialization to Uniswap’s battle-tested infrastructure.
* **Automated Chain Deployments**: Developers can fetch Uniswap's live deployments JSON file to programmatically inject verified contract addresses across Ethereum, Layer-2 networks, and testnets directly into agent contexts.
* **Uniswap AI Skills**: Pre-packaged agent skills that equip LLMs with full contextual knowledge of Uniswap endpoints, allowing agents to fetch quotes, calculate slippage, and construct transaction payloads autonomously.
* **Bounty Opportunity**: The Uniswap Foundation offers \$5,000 in open prizes for creative agentic integrations built across any layer of the Uniswap stack.

---

## 7. End-to-End Hackathon Project Playbook & Synthesis Matrix

By connecting the technical architectures from all five sessions, hackathon teams can build sophisticated multi-protocol projects that align directly with sponsor bounties.

### Cross-Stack Architectural Matrix

| Functional Role | Primary Technology | Key Responsibilities | Hackathon Integration Target |
| :--- | :--- | :--- | :--- |
| **Agent Identity & Trust** | ERC-8004 Registries | Identity NFT minting, signed feedback authorizations, validation registries. | Register an Agent ID NFT on Base or Hedera; log cryptographically signed feedback via Hedera HCS. |
| **Agent Transport** | Google A2A Protocol | Standardized Agent Cards, skill schemas, JSON-RPC communication. | Host an Express/Next.js agent server exposing an A2A Agent Card. |
| **Monetization Rails** | HTTP x402 Protocol | Pay-per-request 402 challenges, EIP-3009/Permit2 signatures, facilitator settlement. | Gate valuable agent tools or APIs behind x402 middleware settled in USD Coin. |
| **Key Sandboxing** | OneClaw / TEE Enclaves | Confidential hardware isolation, spending caps, allowlist policy engines. | Enforce per-request (\$0.25) and daily (\$1.00) caps to prevent rogue wallet draining. |
| **Liquidity & Swaps** | Uniswap API & v4 Hooks | Automated token swaps, intent fills via UniswapX, pool lifecycle hooks. | Route agent earnings into treasury rebalancing or trigger v4 swap hooks based on agent signals. |
| **Rapid Prototyping** | Scaffold Hedera & MCP | Pre-built templates, Hedera Docs MCP, Claude Code skills. | Spin up Next.js + Foundry environments using `npx scaffold-har` with Hedera AI Skills. |
| **Testing Harness** | Hedera Agentic Harness | Autonomous Generator-Evaluator loop using Playwright CLI. | Automate end-to-end integration testing and UI bug fixing before submission. |

### High-Impact Project Archetypes for the Hackathon
Builders looking for inspiration can consider three high-leverage project architectures that span multiple sponsor technologies:

1. **Autonomous DePIN / GPU Compute Broker**:
   * *Architecture*: A broker agent discovers distributed compute nodes via ERC-8004 registries. It benchmarks GPU availability and monetizes access to downstream clients over HTTP x402 using EIP-3009 exact payments.
   * *Integrations*: ERC-8004 Identity Registry + x402 Facilitator + OneClaw policy guardrails.
2. **Onchain Autonomous Hedge Fund with Native Cron Scheduling**:
   * *Architecture*: An autonomous analyst agent aggregates financial signals and executes periodic portfolio rebalancing. It uses Hedera Schedule Service (HSS) to execute onchain cron rebalancing routines, routing trades through the Uniswap API or Uniswap v4 Hooks.
   * *Integrations*: Hedera Schedule Service + Uniswap API / v4 Hooks + Hedera Agent Skills.
3. **Decentralized Agent Reputation Oracle**:
   * *Architecture*: An oracle service that ingests ERC-8004 feedback authorizations, verifies cryptographic counterparty signatures, and publishes immutable reputation score feeds onto the Hedera Consensus Service (HCS), providing real-time credit ratings for autonomous commercial agents.
   * *Integrations*: ERC-8004 Reputation & Validation Registries + Hedera Consensus Service (HCS) + x402 monetization.

### Final 24-Hour Submission Checklist
Before the Sunday 12:00 PM EST deadline, verify that your project complies with all ETHGlobal requirements:
* **Dashboard Confirmation**: Ensure all team members (up to 5) are confirmed on the official ETHGlobal dashboard.
* **Track Declaration**: Explicitly select either the From Scratch Track or register for the Continuity Track on the dashboard.
* **Auditable Git Repository**: Maintain clean commit histories in small chunks with clear documentation; include a `README.md` explaining the problem, system architecture, and explicit partner technology usage.
* **AI Provenance Log**: Disclose how AI was used, highlighting human reasoning versus prompt delegation, and include committed prompt plans.
* **Functional Live URL**: Deploy a functional web application testable by judges on their own machines without manual configuration.
* **Demo Video Under 4 Minutes**: Record and edit a video (maximum 4 minutes) walking through motivation, architecture, sponsor integrations, and a live working demo. Plan for at least one hour of editing.
* **Partner Bounty Selection**: Select all relevant partner prize categories on the dashboard (Hedera, Uniswap Foundation, ENS, Blockchain, Tachi) with detailed integration descriptions.
