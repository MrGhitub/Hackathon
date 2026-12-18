# AGENT.md — MOKENGELI Repository Guide

This repository hosts **MOKENGELI**, the agentic fraud-shield prototype for the Rawbank Hackathon (mule network detection and dismantling on a simulated illicocash wallet).

> **Important:** All data is **100% fictional** (`SIMULATION`). Do not use real Rawbank/illicocash branding or real customer data.

---

## 1. Repository Structure

```text
.
├── Project.md                 # Full hackathon specification & demo script
├── AGENT.md                   # This guide
├── .env.example               # Environment variables template
├── package.json               # npm workspaces root (apps/api, packages/shared)
├── packages/
│   └── shared/                # Shared TypeScript types & enums (@mokengeli/shared)
│       ├── events.ts          # Actor, EventType, MkEvent, RiskResult, GraphNode, GraphEdge
│       └── index.ts           # Re-exports events + rule, transaction, and guardian types
└── apps/
    ├── api/                   # NestJS + Prisma + SQLite backend (port 3001)
    │   ├── prisma/
    │   │   ├── schema.prisma  # SQLite data model
    │   │   ├── seed-data.ts   # Reusable seedDatabase() used by CLI seed & POST /demo/reset
    │   │   └── seed.ts        # CLI entrypoint
    │   ├── src/
    │   │   ├── alerts/        # Alert management & human approve/reject execution
    │   │   ├── blue/          # Blue defense agent (LLM tool loop + deterministic fallback)
    │   │   ├── demo/          # /demo/reset, /demo/config, /demo/shield, /demo/llm
    │   │   ├── events/        # Event persistence, SSE /stream, RuntimeConfigService
    │   │   ├── graph/         # Union-Find cluster builder & GET /graph
    │   │   ├── guardian/      # Field agent, victim (FR/LN), and lent-account notifications
    │   │   ├── illico/        # Simulated illicocash accounts, device rebind, transfers, cashouts
    │   │   ├── llm/           # Anthropic/OpenAI tool-calling client with timeout
    │   │   ├── metrics/       # GET /metrics KPIs
    │   │   ├── prisma/        # Global PrismaService
    │   │   ├── red/           # Attack scenarios (BASE & EVASION)
    │   │   ├── risk/          # Feature computation, rule evaluation (M3–M9, L1+), backtesting
    │   │   └── rules/         # GET /rules, rule proposal & activation
    │   └── test/
    │       └── api.e2e.spec.ts
    └── web/                   # Frontend directory tree (React + Vite + Tailwind, to be implemented)
        └── src/
            ├── components/
            └── hooks/
```

---

## 2. Tech Stack & Runtime Rules

- **Backend:** NestJS 10 + TypeScript + Prisma 5 + SQLite (`apps/api/prisma/dev.db`)
- **Real-time:** Server-Sent Events (`GET /stream`)
- **Shared Contract:** `packages/shared` (`@mokengeli/shared`), must be built before `apps/api` when types change
- **Important TypeScript / NestJS note:** NestJS dependency injection relies on `emitDecoratorMetadata`. Do **not** run `apps/api` directly through `esbuild`/`tsx`—use `tsc`-compiled output (`npm run build:api`, `npm run dev:api`, `npm run test:api`).

---

## 3. Common Commands

Run from the repository root:

```bash
# Install workspace dependencies
npm install

# Build shared types (run after editing packages/shared/)
npm run build:shared

# Prisma schema & database setup (inside apps/api/)
npm run prisma:generate
npm run prisma:push
npm run prisma:seed

# Build & run backend API (http://localhost:3001)
npm run build:api
npm run dev:api

# Run backend end-to-end tests
npm run test:api
```

Environment configuration template is in `.env.example` (runtime file at `apps/api/.env`):
- `DATABASE_URL="file:./dev.db"`
- `LLM_PROVIDER=anthropic` (`anthropic` or `openai`)
- `LLM_API_KEY=...`
- `LLM_MODEL=...`
- `LLM_TIMEOUT_MS=8000`
- `LLM_ENABLED=true` (`false` forces deterministic fallbacks without external API calls)
- `PORT=3001`

---

## 4. Frozen API Endpoints (`apps/api`)

| Method | Route | Description |
|---|---|---|
| `GET` | `/illico/accounts` | List customers and their `DeviceLink` sessions |
| `POST` | `/illico/accounts` | Create customer `{ name, phone, deviceId, backdateHours?, role? }` |
| `POST` | `/illico/device/rebind` | Rebind account to new device `{ customerId, deviceId, backdateHours?, markRole? }` (disables previous active link) |
| `POST` | `/illico/transfers` | Transfer `{ fromCustomerId, toPhone, amount }` |
| `GET` | `/illico/agents` | List field agents (`AG-001..AG-003`, `AG-007..AG-009`) |
| `POST` | `/illico/agents/:code/cashout` | Cashout `{ customerId, amount }` evaluated by `RiskService` when shield is ON |
| `GET` | `/graph` | Returns `{ nodes: GraphNode[], edges: GraphEdge[] }` |
| `GET` | `/alerts` | List alerts with `pendingActions` |
| `POST` | `/alerts/:id/approve` | Approve pending actions (optional `{ actionId }`) |
| `POST` | `/alerts/:id/reject` | Reject pending actions (optional `{ actionId }`) |
| `GET` | `/guardian/notifications` | List notifications for PhoneSimulator |
| `POST` | `/guardian/field-agent/respond` | `{ notificationId, answer: 'REFUSED' \| 'PAID_ANYWAY' }` |
| `POST` | `/guardian/customer/respond` | `{ notificationId, answer: 'SCAMMED' \| 'LEGIT' \| 'LENT' \| 'NOT_RECOGNIZED', testimony? }` |
| `GET` | `/rules` | List rules (`M3`–`M9` base, `L1+` learned) with backtest stats |
| `POST` | `/rules/:id/activate` | Activate a proposed learned rule |
| `POST` | `/red/run` | Run scenario `{ variant: 'BASE' \| 'EVASION', shield: boolean, stepDelayMs?: number }` |
| `GET` | `/metrics` | KPI snapshot (`savedAmount`, `lostAmount`, `detectionDelaySec`, `frozenAccounts`, `suspendedAgents`, `falsePositives`, etc.) |
| `GET` | `/stream` | SSE stream of `MkEvent` |
| `GET` | `/events` | Recent persisted events (`?limit=100`) |
| `POST` | `/demo/reset` | Reset database to initial seed and reset runtime toggles |
| `GET` / `POST` | `/demo/config`, `/demo/shield`, `/demo/llm` | Inspect or toggle `shieldEnabled` / `llmEnabled` |

---

## 5. Architecture & Core Invariants

1. **Deterministic Blocking, Optional LLM:**
   Cashout risk scoring (`ALLOW < 40`, `VERIFY 40–69`, `HOLD >= 70`) is deterministic and must always work when `LLM_ENABLED=false` or when the LLM times out.
2. **Ground Truth Isolation:**
   `Customer.role` (`CUSTOMER | VICTIM | MULE | LENT`) and `Transaction.isFraud` are ground truth used by `RedService`, `MetricsService`, and backtesting—never read by `RiskService` or `FeaturesService`.
3. **Human-in-the-Loop Heavy Actions:**
   `freeze_cluster`, `suspend_agent_float`, and `activate_rule` always require human validation via `/alerts/:id/approve` or `/rules/:id/activate`.
4. **Device Session & Channel Safety:**
   Each account has at most one active `DeviceLink`. When an account has been rebound (e.g., Sarah `cust-sarah`), `GuardianService.askAccountHolders` sends via `SMS` rather than `APP` so the fraudster's phone does not receive the warning.
5. **Adaptive Graph & Learning Loop:**
   - Base scenario links mules via transfers from `< 7 days` accounts and anomalous/rebound old accounts.
   - `EVASION` uses 1 victim per mule, 85% cashout, no inter-mule transfers, and 3 neighboring `TSHANGU` agents (`AG-007`, `AG-008`, `AG-009`).
   - Once `L1` (`sync_cashout_accounts_2h >= 3`, weight `60`) is proposed, backtested (`< 5%` FP rate), and activated, `GraphService` automatically enables `linkOnSyncCashout` so synchronized cashouts link together in the graph.
6. **Reset Consistency:**
   Both `npm run prisma:seed` and `POST /demo/reset` share `seedDatabase()` in `apps/api/prisma/seed-data.ts`—never duplicate seed logic elsewhere.
