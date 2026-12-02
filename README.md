# ResolvAI

ResolvAI is an e-commerce customer-support demo built for Homingo Hack Days 2026, Track 1: Agents (Planning, Tools & Safety). It demonstrates a ReAct-style support workflow that identifies an order-related request, plans a simulated action, applies deterministic safety checks, and explains the result.

The workflow uses rule-based intent and order-ID detection in browser JavaScript; it does not call an LLM. Sample orders and audit entries are stored in MongoDB. Refund processing and courier tracking are simulated, and no real ecommerce marketplace, payment gateway, or courier service is connected.

## Table of contents

- [Features](#features)
- [How it works](#how-it-works)
- [Technology](#technology)
- [AI usage](#ai-usage)
- [Project structure](#project-structure)
- [Requirements](#requirements)
- [Setup and run](#setup-and-run)
- [Using the demo](#using-the-demo)
- [API](#api)
- [Authentication and security](#authentication-and-security)
- [Configuration](#configuration)
- [Limitations](#limitations)
- [Possible next steps](#possible-next-steps)
- [Hackathon demo](#hackathon-demo)

## Features

- English and Hindi customer-support interface with preset scenarios and a chat input.
- Five visible workflow phases: Perception, Tool Planning, Safety Check, Tool Execution, and Synthesis.
- Auto-run and step-by-step modes for inspecting the reasoning trace.
- Deterministic refund guardrail: requests up to ₹2,000 can proceed through the autonomous demo path; higher-value requests are escalated.
- Sample order updates and audit-ledger entries persisted in MongoDB.
- Demo data, architecture, and guardrails views, plus a control to reset the database to its sample state.
- Email/password sign-up and login, email verification, password reset, logout, and account deletion.
- Server-created workspaces with tenant-scoped order, ledger, update, and reset operations.
- Authentication/API rate limits, secure HTTP headers, loading feedback, validation, empty-table messages, and a custom 404 page.
- Optional PostHog analytics and Sentry browser error reporting, activated only after explicit consent and only when configured.
- Optional text-to-speech playback through the browser's Web Speech API.

## How it works

```mermaid
flowchart LR
    U[Customer query or preset] --> UI[Browser UI and rule-based intent detection]
    UI --> P[Plan action and show trace]
    P --> G{Safety checks}
    G -->|Allowed demo action| API[Express API]
    G -->|High-value refund| E[Escalation recorded in demo]
    API --> DB[(MongoDB: orders and audit_ledger)]
    DB --> UI
    P --> S[Explain result to customer]
```

The browser detects an intent and an order ID using English and Hindi keyword rules. It then displays the planned steps and applies the demo's guardrails. Express and Mongoose read or update the sample order and audit data in MongoDB. Payment outcomes and courier tracking responses are not live integrations.

### Marketplace identification

The demo extracts an `ORD-...` reference and looks for an exact match in its sample orders. It does **not** determine whether an order came from Amazon, Flipkart, or another ecommerce platform: the sample order records do not contain a marketplace/source field, and the app has no marketplace connections. An order ID alone is not a reliable way to infer its source.

For a live product, marketplace identification is a planned integration: with the customer's authorization, connect to the relevant platform APIs, store each platform's source and external order ID with the order, and look up orders using the verified connected account. If the source or order cannot be verified, ask the customer to clarify instead of guessing. This is future work, not functionality in this hackathon demo.

## Technology

| Area | Technologies |
| --- | --- |
| Frontend | HTML, CSS, vanilla JavaScript |
| Styling | CSS and Tailwind CSS loaded from its CDN |
| Backend | Node.js, Express |
| Persistence | MongoDB through Mongoose |
| Fonts | Google Fonts (Inter and JetBrains Mono) |

## AI usage

The running application does not use an AI model or call an AI API. Intent detection and action selection use deterministic English and Hindi keyword rules in the browser. The workflow is designed to demonstrate the stages of a ReAct-style agent, not to claim that an LLM is reasoning behind the scenes.

GitHub Copilot and Gemini were used as development-assistance tools; neither is integrated into the running application.

The application libraries are Node.js, Express, Mongoose, and dotenv on the server, plus vanilla JavaScript and Tailwind CSS for the browser UI. Tailwind CSS and Google Fonts are loaded from external CDNs.

## Project structure

```text
.
├── About_&_Contact/             # Project information dialog
├── assets/                      # UI assets
├── Customer_Support/            # Customer support panel
├── Demo_Data_&_Guardrails/      # Demo data, architecture, and guardrails panel
├── Footer/                      # Footer section
├── Navbar/                      # Navigation and controls
├── ReAct_Cycle/                 # Workflow phase display
├── Reasoning_Engine/            # Reasoning trace panel
├── css/                         # Shared styles
├── js/
│   ├── app.js                   # UI behavior, intent detection, and demo workflow
│   ├── auth.js                  # Login, verification/reset UX, and consent-gated telemetry
│   └── sections-bootstrap.js    # Mounts page sections
├── 404.html                     # Branded not-found page
├── privacy.html                 # Privacy policy draft and tracking preferences
├── terms.html                   # Terms of use draft
├── .env.example                 # Local environment variable example
├── index.html                   # Main page
├── package.json                 # Dependencies and start command
└── server.js                    # Express API and MongoDB setup
```

## Requirements

- Node.js and npm
- A MongoDB server running locally or reachable through a connection URI

MongoDB Compass is optional and can be used to browse the database.

## Setup and run

1. Install MongoDB Server and `mongosh`, then start ResolvAI's isolated local, single-node replica set. This leaves any MongoDB service on port `27017` untouched:

   ```powershell
   .\scripts\start-local-mongodb.ps1
   ```

   The local replica set stores data under `%LOCALAPPDATA%\ResolvAI\MongoDB\rs0` and listens only on `127.0.0.1:27018`. It enables transactions for development but does not provide high availability.

2. Copy `.env.example` to `.env`, configure a working SMTP sender (required for account verification/reset), then install dependencies and start the app:

   ```powershell
   Copy-Item .env.example .env
   npm install
   npm start
   ```

3. Open [http://localhost:3000](http://localhost:3000).

On startup, the server connects to the `Resolve_AI` database, assigns legacy demo records to a reserved demo workspace, and seeds its sample orders and transactions if empty. A new verified account receives its own isolated workspace and sample data. The app serves the frontend and API from the same local server.

Run `npm test` for unit and HTTP tests. To exercise transactional rollback, reset, password reset, and account deletion against a replica set, set the integration URI to a disposable transaction-capable MongoDB and run:

```powershell
$env:MONGODB_INTEGRATION_TEST_URI = 'mongodb://127.0.0.1:27018/?replicaSet=rs0'
npm run test:integration
Remove-Item Env:\MONGODB_INTEGRATION_TEST_URI
```

The integration test creates and drops a uniquely named test database; never point it at production.

## Using the demo

1. Create an account and follow the verification email. Configure SMTP before registering; unverified accounts cannot sign in.
2. Choose one of the preset scenarios or enter a query referring to a sample order, such as `ORD-8492`.
3. Select **Auto Run** or **Step-by-Step**. In step-by-step mode, use **Next Step** to inspect the trace or **Run All** to finish it.
4. Review the sample orders, audit ledger, and guardrails in the right-hand panel.
5. Use **Reset Data** to replace only your workspace's demo records. **Delete account** permanently removes your account and its live workspace data after password confirmation.

The preset scenarios demonstrate a low-value refund, a tracking inquiry, an address update, and a high-value refund that is escalated. The app changes sample data only; it does not issue refunds or contact a courier.

## API

The Express server provides these local endpoints:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Reports MongoDB connection status, database name, and transaction support. |
| `POST` | `/api/auth/register` | Creates an account and isolated workspace; sends a verification link. |
| `POST` | `/api/auth/verify` | Verifies a one-time email token. |
| `POST` | `/api/auth/verification-email` | Requests a replacement verification email. |
| `POST` | `/api/auth/login` | Starts a seven-day HttpOnly session for a verified account. |
| `POST` | `/api/auth/logout` | Revokes the current session. |
| `GET` | `/api/auth/me` | Returns the signed-in account. |
| `POST` | `/api/auth/forgot-password` | Sends a time-limited password reset link when the account exists. |
| `POST` | `/api/auth/reset-password` | Changes the password and revokes existing sessions. |
| `DELETE` | `/api/auth/account` | Deletes the authenticated account and its workspace after password confirmation. |
| `GET` | `/api/state` | Returns only the authenticated user's workspace orders and transactions. |
| `PATCH` | `/api/orders/:orderId` | Updates an order in the authenticated workspace. |
| `POST` | `/api/operations` | Records an audit transaction and applies a workspace-scoped update. |
| `POST` | `/api/transactions` | Adds an audit-ledger transaction to the authenticated workspace. |
| `POST` | `/api/reset` | Replaces only the authenticated workspace data with sample records. |

All data-changing APIs require a valid session and same-origin browser request. MongoDB does not provide native row-level security; workspace isolation is enforced by server-side tenant filters and compound tenant indexes. Review and test that boundary before introducing shared-tenant membership or production data.

## Authentication and security

The app now has email/password authentication, salted scrypt password hashes, one-time hashed verification/reset tokens, HttpOnly/SameSite session cookies, logout/revocation, origin checks, Helmet security headers, input checks, and rate limits. Auth routes are limited to 8 attempts per 15 minutes per client IP; API requests are limited to 120 per minute. These in-memory limits are per process; a horizontally scaled deployment needs a shared rate-limit store and correct trusted-proxy settings.

Each self-service account receives a server-generated tenant ID. API queries, modifications, reset, and account deletion are scoped to that tenant. This is application-level isolation—not database-native row-level security. MongoDB has no built-in RLS policies; do not describe this as native RLS. The demo currently gives each account its own workspace and has no shared workspace roles/invitations.

MongoDB must be configured as a replica set (or use MongoDB Atlas) for operations that update multiple collections. Reset, account deletion, password reset/session revocation, and order operations run in transactions; on a standalone server these actions fail with HTTP 503 rather than risking partially written data. The server logs a warning on standalone startup and the signed-in UI displays the limitation. To use a local replica set, configure `mongod` with a replica-set name and initialize it with `rs.initiate()` in `mongosh`. Back up existing data and coordinate any service restart before changing an existing MongoDB installation.

SMTP must be configured for verification and password-reset links. Production must use HTTPS and set `PUBLIC_APP_URL` to the canonical HTTPS origin. `TRUST_PROXY=true` should only be used behind a correctly configured trusted reverse proxy. PostHog and Sentry load only after opt-in and only if configured; the browser PostHog project key and Sentry DSN are public identifiers, not privileged API secrets. SMTP credentials and MongoDB credentials remain server-side.

The policy pages are implementation drafts, not legal advice. Review them and set an actual operator/contact/jurisdiction before launch. The visible chat text is the transcript for browser text-to-speech; the project contains no video or pre-recorded audio to caption.

### MongoDB Atlas backups

Backups are not provisioned by this repository. In Atlas, enable Cloud Backup for the production cluster, select a retention schedule that meets your recovery requirements, restrict backup/restore roles, and periodically test a point-in-time restore into a separate cluster. Record the RPO/RTO, retention, access owners, and deletion/backup-expiry expectations. Do not store backup credentials in the frontend or commit them to `.env`.

## Configuration

The app loads optional variables from a local `.env` file:

| Variable | Default | Description |
| --- | --- | --- |
| `MONGODB_URI` | `mongodb://127.0.0.1:27018/?replicaSet=rs0` | MongoDB connection URI; the development default targets the local replica set. |
| `PORT` | `3000` | Local HTTP port. |
| `PUBLIC_APP_URL` | Local request origin | Canonical app URL used to build verification and reset links; required in production. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | — | SMTP transport settings. |
| `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | — | Optional SMTP auth pair and required sender address. |
| `POSTHOG_KEY` | — | Optional PostHog project key; tracking stays off until consent. |
| `POSTHOG_HOST` | `https://us.i.posthog.com` | PostHog project host (for example the EU host). |
| `SENTRY_DSN` | — | Optional browser Sentry DSN; tracking stays off until consent. |
| `TRUST_PROXY` | `false` | Set to `true` only when deployed behind a trusted one-hop reverse proxy. |
| `NODE_ENV` | — | Set to `production` to enable Secure session cookies. |

The database name is set to `Resolve_AI` in the server. The `.env` file is ignored by Git; never expose or commit SMTP/MongoDB credentials.

## Limitations

- Intent detection is deterministic keyword matching, not an LLM-based conversational system.
- Orders and transactions are sample data; the demo is not connected to a production order system.
- The demo cannot identify an order's marketplace from its ID and does not connect to Amazon, Flipkart, or other ecommerce platforms.
- Refunds, courier tracking, and escalation are simulated. No real payment, courier, or human-support service is contacted.
- Tailwind CSS and the selected fonts are loaded from external CDNs.
- Email-dependent flows require SMTP configuration. Optional telemetry requires service configuration and explicit browser consent.
- Atlas backups, retention, restore drills, and production monitoring are operator tasks and are not enabled automatically.
- Account deletion removes live records but cannot immediately erase data already retained in database backups.

## Possible next steps

Before production, the following operational and product work remains:

- Add automated tests for the intent rules, safety guardrails, and API routes.
- Explore an optional LLM-backed intent/response layer while retaining deterministic policy checks before any action.
- For a live product, add authorized marketplace integrations, save marketplace/source metadata with each external order ID, and clarify rather than guess when an order source cannot be verified.
- Connect to sandbox payment and courier APIs before considering any production integrations.
- Configure Atlas backup retention and conduct restore drills; configure external rate-limit storage for multiple instances.
- Add integration tests against MongoDB that prove cross-workspace reads, writes, reset, and deletion are denied.
- Review legal policies, production CSP/CDN usage, SMTP deliverability, and telemetry retention with the deployment owner.

## Hackathon demo

The project is a four-member team demo for Homingo Hack Days 2026. Add the short demo-video link to the Homingo Hack Days dashboard as required by the event.
