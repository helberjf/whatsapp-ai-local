# Whats AI

[![Tests](https://github.com/helberjf/whatsapp-ai-local/actions/workflows/tests.yml/badge.svg)](https://github.com/helberjf/whatsapp-ai-local/actions/workflows/tests.yml)
![Node.js 22.13+](https://img.shields.io/badge/node-%E2%89%A522.13-339933?logo=node.js&logoColor=white)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**A local WhatsApp customer-service workspace for small businesses: shared inbox, CRM, team queue, scheduled messages, automatic replies, and AI answers grounded in the business's own catalog and documents.**

Small businesses often answer customers from one phone, with no queue, no history of who answered what, and no safe way to use AI without it inventing prices or deadlines. Whats AI runs on one Windows computer, pairs with WhatsApp as a linked device, and gives a team a browser workspace to organize those conversations. AI can draft or send answers, but only from the business's catalog and knowledge base, behind explicit opt-in switches and an output guard.

I designed and built it end to end: product scope, backend, frontend, data model, AI/RAG pipeline, Windows launcher and test suites. The interface is in Brazilian Portuguese; code and documentation are in English and Portuguese.

**Jump to:** [Demo](#try-the-demo) · [Highlights](#engineering-highlights) · [Architecture](#architecture) · [Trade-offs](#design-trade-offs) · [Validation](#validation) · [Docs](#documentation)

## At a glance

| | |
| --- | --- |
| **Stack** | Node.js 22 (no framework), vanilla JavaScript/CSS frontend (no build step), PostgreSQL 16, Redis, Docker Compose, [Evolution API](https://github.com/EvolutionAPI/evolution-api) as the WhatsApp connector, Playwright |
| **AI** | 12 selectable providers (OpenAI, Anthropic, Gemini, Ollama, Groq, OpenRouter and others), hybrid BM25 + embedding retrieval, local Whisper transcription, Windows or OpenAI text-to-speech |
| **Security** | Loopback-only HTTP server, per-process API token, host/origin validation, API keys encrypted with Windows DPAPI before any database write |
| **Quality** | 550+ Node tests (`node:test`) plus Playwright browser tests with fake connectors; opt-in PostgreSQL integration tests in isolated schemas; CI on every push |
| **Runtime dependencies** | Two npm packages: `pg` and `pdfjs-dist` |

## Preview

Screenshots come from the isolated demo with fictional contacts. They contain no real conversations, phone numbers or credentials.

| Conversation workspace | Automatic reply editor |
| --- | --- |
| ![Whats AI with an expanded conversation and sidebar search](docs/screenshots/workspace.png) | ![Split trigger editor with conditions and response composer](docs/screenshots/triggers.png) |
| Knowledge base and grounded answers | Team dashboard |
| ![Knowledge documents and grounded answer workflow](docs/screenshots/knowledge.png) | ![Team dashboard with waiting queue, response time, AI share, satisfaction and hourly arrivals](docs/screenshots/team-dashboard.png) |

<details>
<summary>More screenshots: media, voice flow, WhatsApp features, PDF reader</summary>

| Audio, video and message actions | Replies, reactions, edits, location and contact cards |
| --- | --- |
| ![Message media controls in the demo conversation](docs/screenshots/media.png) | ![Quoted reply, reaction, edited message, shared location and contact card in the demo](docs/screenshots/whatsapp-features.png) |
| Voice message review | Voice flow: transcription → AI reading → text or voice reply |
| ![Recorded audio preview before explicit sending](docs/screenshots/voice-recorder.png) | ![Three-stage voice flow with voice settings and preview](docs/screenshots/voice-flow.png) |
| In-app PDF reader | Local AI startup |
| ![PDF document rendered locally inside the conversation workspace](docs/screenshots/document-preview.png) | ![Local AI startup controls with fictional demo data](docs/screenshots/local-ai.png) |

</details>

## Try the demo

The demo needs only Node.js 22.13 or later: no Docker, WhatsApp account or AI key. It uses a temporary data directory and an in-process fake connector, never sends real messages, and disables background reply workers.

```powershell
npm ci
npm run demo
```

Open <http://127.0.0.1:8876/> and stop it with **Ctrl+C**, which removes its temporary data.

## What it does

- **Shared inbox:** search, filters, labels, global search (**Ctrl+K**), drafts preserved across refreshes, up to 10 WhatsApp accounts, each in its own workspace.
- **Full WhatsApp messaging:** text, media, voice notes, polls, stickers, locations, contact cards, quoted replies, reactions, edits, pins, mute, archive, block and profile/privacy settings.
- **CRM:** contact status, labels, notes, pipeline stage, follow-ups and per-contact automation preferences.
- **Team operation:** a waiting queue with response deadlines, conversation assignment and transfer notes, bulk actions, `/` quick replies, and a dashboard with first-response time, AI vs. human share and satisfaction.
- **Automation:** first-contact, keyword and outside-business-hours triggers with multi-step responses; text messages scheduled for later.
- **AI assistant:** drafts or automatic answers grounded in the catalog and knowledge base, with audience rules, rate limits and handoff to a person when the answer is not supported.
- **AI-assisted sales (opt-in):** qualify leads in the CRM, book meetings in free agenda slots with reminders, send a Pix payment code checked against the catalog price, or send a contract.
- **Voice:** local Whisper transcription, AI reading transcribed audio, and replies as text or synthesized voice notes.

Every feature that writes to customers starts **off**. Details, defaults and limits for each one are in [docs/features.md](docs/features.md).

## Engineering highlights

These are the parts I would walk through in a technical interview.

**1. Several reply workers, one answer per message.** Triggers, the keyword robot and the AI assistant all watch the same inbox. Each worker *claims* an incoming message during its scan (priority: trigger → robot → assistant), so only one of them answers. Up to 4 AI generations and 6 sends run in parallel, with at most one task per contact, so one slow customer does not block the others. An automatic reply that cannot leave within 15 minutes is never sent late; the conversation is flagged **Sem resposta** for a person. See [`lib/concurrency.cjs`](lib/concurrency.cjs) and [`lib/assistant.cjs`](lib/assistant.cjs).

**2. Hybrid retrieval with graceful degradation.** Documents are split into passages and ranked by BM25 (with Portuguese normalization) and by embedding similarity, merged with Reciprocal Rank Fusion. If the embedding model is missing or the provider fails, search falls back to keywords, shows why, and retries later. Each passage gets a confidence level, and the business chooses how strict the AI context is. The pipeline and a measured evaluation are in [docs/rag.md](docs/rag.md).

**3. An output guard against hallucinated facts.** Before any AI answer is shown or sent, [`lib/answer-guard.cjs`](lib/answer-guard.cjs) checks that every price, deadline, opening hour, percentage, phone number, document number and address in it appears in the context the model received. A failing answer is withheld and handed to a person. The guard is pattern-based, and its limits are documented: it cannot catch an invented claim that carries no such data.

**4. A safe migration from files to PostgreSQL.** The first version stored state in JSON and SQLite. On first start, the new version reserves its port, imports everything in **one PostgreSQL transaction**, re-encrypts legacy plaintext keys before insertion, verifies the result and only then writes a migration marker. A failure rolls back and stops startup instead of silently falling back. See [`lib/postgres-migration.cjs`](lib/postgres-migration.cjs).

**5. Honest delivery semantics.** A message sent to a remote connector and a row written locally cannot be one atomic transaction. Scheduled sends use persisted reservations to avoid duplicates, and when a process stops mid-send the job is marked **uncertain** instead of being retried blindly. Unsupported connector operations return an error instead of a fake success.

**6. Efficient synchronization.** One shared, incremental conversation list replaces repeated full listings, the browser receives only changed conversations (deltas), long lists render only visible rows, and real-time connector events over WebSocket trigger work immediately, with polling as a fallback. See [`lib/chat-delta.cjs`](lib/chat-delta.cjs) and [`lib/evolution-events.cjs`](lib/evolution-events.cjs).

## Architecture

```mermaid
flowchart LR
    Browser[Vanilla JS browser UI] -->|Loopback HTTP + session token| Node[Node.js HTTP server]
    Node --> Services[CRM · scheduling · triggers · assistant · team · knowledge]
    Services --> CentralDB[(PostgreSQL whatsapp_central: attendance, knowledge, catalog, vectors)]
    Services --> Files[Local media files]
    CentralDB --> Vault[Credentials encrypted with Windows DPAPI]
    Node --> Evolution[Evolution API + local extension]
    Evolution --> ConnectorDB[(PostgreSQL whatsapp: messages, session)]
    Evolution --> Redis[(Redis)]
    Evolution --> WhatsApp[WhatsApp linked device]
    Services --> Optional[Optional AI provider / local Whisper / Ollama]
```

| Area | Implementation |
| --- | --- |
| Browser | [`public/`](public/): native DOM, CSS and JavaScript; no frontend framework or build step. Installable as a PWA. |
| HTTP boundary | [`server.cjs`](server.cjs): request validation, local-origin protections, per-account routing and connector calls. |
| Connector adapter | [`lib/evolution.cjs`](lib/evolution.cjs): normalizes Evolution records, checks capabilities and maps native operations. |
| Domain services | [`lib/`](lib/): independently testable services for scheduling, triggers, assistant, CRM, team, transcription, retrieval, voice and sales. |
| Persistence | [`lib/postgres.cjs`](lib/postgres.cjs): JSONB state documents with row locks plus separate tables for knowledge and credentials. [`lib/store.cjs`](lib/store.cjs) offers the same interface on SQLite for tests and the demo. |
| Infrastructure | [`infra/compose.yaml`](infra/compose.yaml): Evolution API 2.3.7, PostgreSQL 16, Redis 7 and persistent volumes. |
| Windows lifecycle | [`scripts/`](scripts/): configuration, start/stop in Node, desktop shortcut with a progress window, optional start at sign-in. |

For a guided code read, follow [message routing](lib/messaging-routes.cjs), [reply coordination](lib/concurrency.cjs), [scheduling](lib/scheduler.cjs), [team queue and metrics](lib/team.cjs), [knowledge retrieval](lib/knowledge.cjs), [embeddings](lib/embeddings.cjs) and [credential storage](lib/credentials.cjs).

## Design trade-offs

| Choice | Benefit | Cost or boundary |
| --- | --- | --- |
| Loopback-only Windows application with attendant names | Keeps the account and the workspace on one machine while supporting assignment and queue metrics. | Attendant names do not enforce identity or permissions. This is not a hosted multi-user service; it depends on the machine, Node and Docker staying up. |
| Vanilla browser UI and Node server | No build pipeline; direct local installation; two runtime dependencies. | UI state, rendering performance and accessibility must be managed by hand as the interface grows. |
| PostgreSQL for central state, SQLite for tests and demo | Transactions and row locks in production; the demo and tests run without Docker through the same store interface. | Two backends must keep the same contract; reply workers still assume one application process. |
| Windows DPAPI for credentials | Keys are bound to the Windows user and never stored in plaintext. | Moving the database to another machine or user does not move usable keys; they must be re-entered. |
| Evolution linked-device connector | Rich conversation and media operations through a local integration boundary. | History, delivery receipts and native features depend on WhatsApp and the connector. A send cannot be guaranteed exactly once. |
| Hybrid BM25 + embedding retrieval with keyword fallback | Exact vocabulary and semantic matches; search keeps working when embeddings fail. | Indexing adds latency, storage and provider cost; cloud embeddings send passages to that provider. Scores are not calibrated confidence. |
| Explicit switches, per-message claims and deadlines | Separates suggestions from automatic sending and prevents competing replies. | Missed or uncertain work needs a person to review it. |

## Validation

```powershell
npm test
npx playwright install chromium
npm run test:e2e
```

The Node suite covers domain behavior, HTTP contracts, persistence, retries and uncertain delivery, frontend state and credential handling. The Playwright suite drives the real interface at desktop and mobile sizes against isolated fixtures and fake connectors. Neither needs a paired WhatsApp session, and neither sends messages to real contacts. PostgreSQL integration tests are opt-in and run in randomly named `qa_*` schemas. The RAG pipeline has its own evaluation with measured results in [docs/rag.md](docs/rag.md). Scope and fixture boundaries are in [docs/testing.md](docs/testing.md).

GitHub Actions runs `npm test` on Windows for every push and pull request ([workflow](.github/workflows/tests.yml)).

## Current limits

- Single machine, single application process, no per-person login. Using it from several computers would need authentication, HTTPS and a new deployment design.
- Groups support reading history and sending text manually; there are no bulk campaigns, group management, calls or status/stories.
- Scheduled messages are text-only and depend on the computer, network and WhatsApp connection staying available.
- AI answers still need review appropriate to the task: in the [RAG evaluation](docs/rag.md) the local model added some unsupported statements, and the output guard catches invented numbers and addresses, not every unsupported sentence.
- Native features (delete, polls, edits, disappearing messages) depend on WhatsApp and the connector; unsupported operations return an error.

The full list is in [docs/features.md](docs/features.md#current-limits).

## Run with your WhatsApp account

Requirements: Windows, Node.js 22.13+, Docker Desktop with Linux containers, and a WhatsApp account to pair as a linked device.

```powershell
npm ci
npm start
```

The launcher prepares local credentials, starts Docker and the databases, and opens <http://127.0.0.1:8766/>. In **Conexão WhatsApp**, choose **Conectar WhatsApp** and scan the QR code from **Linked devices** on the phone. Automatic replies stay off until you enable them.

Multiple accounts, launchers, local transcription, local AI with Ollama, backups and troubleshooting are covered in [docs/operations.md](docs/operations.md).

## Documentation

| Document | Contents |
| --- | --- |
| [docs/features.md](docs/features.md) | Every feature with its defaults, AI settings, team tools, voice flow and current limits |
| [docs/operations.md](docs/operations.md) | Installation, accounts, launchers, transcription, privacy, persistence, backup and diagnostics |
| [docs/rag.md](docs/rag.md) | Retrieval pipeline, evaluation results and how to repeat them (Portuguese) |
| [docs/testing.md](docs/testing.md) | Test suites, fixtures and manual checks |

## Author

Built by **Helber Soares** · [GitHub](https://github.com/helberjf)

Released under the [MIT License](LICENSE).
