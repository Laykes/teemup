# Trinity Arena

**Trinity Arena** is a real-time cooperative MMO-roguelite for the browser built with an authoritative Node.js/WebSocket simulation server and a zero-framework TypeScript/HTML5 Canvas client.

Players team up in classic trinity roles (**Tank**, **Healer**, and **Damage Dealer**) to clear escalating enemy waves, trigger dynamic arena micro-events, draft synergistic roguelite perks, and defeat multi-phase world bosses—supported by autonomous role-aware bots, client-side prediction, and persistent meta-progression.

---

## Key Features

- **Cooperative Trinity Combat** — Distinct Tank, Healer, and Damage Dealer kits with threat/aggro management, role-specific abilities, and the **Trinity Flow** team overdrive mechanic.
- **Boss Encounters & Micro-Events** — Multi-phase boss fights (such as *Omega Core*) alongside dynamic arena events (*Overcharge Shrine*, *Rift Runner*, *Swarm Frenzy*).
- **Roguelite Perk Drafting** — Tiered perk rarity system with generic and role-specific perk registries wired into a deterministic stat pipeline.
- **Role-Aware Bot Population** — Autonomous bots dynamically balance room compositions, buddy up with players, steer through combat, and draft perks.
- **Persistent Meta-Progression** — Seamless guest-to-account upgrade flow, authentication via Better Auth (email/password + optional Discord and Google OAuth), cosmetics shop, and seasonal Battle Pass progression.
- **Custom 2D Renderer & Procedural Audio** — Layered HTML5 Canvas rendering (telegraphs, particles, trails, status auras, skins) paired with a Web Audio API sound synthesizer.

---

## Architecture

The codebase is organized as a strict-TypeScript ESM monorepo split into three boundaries—`shared`, `server`, and `client`—sharing simulation logic, protocol schemas, and modular configuration.

```mermaid
flowchart LR
    subgraph Client["Browser Client (Vite + TypeScript)"]
        Input["Input Manager"] --> Pred["Prediction & Reconciliation"]
        Pred --> WSClient["WebSocket Client"]
        WSClient --> Interp["Entity Interpolation (100 ms)"]
        Interp --> Renderer["2D Canvas Renderer & Web Audio"]
        UI["HUD / Lobby / Shop / Auth UI"] <--> APIFetch["HTTP API Client"]
    end

    subgraph Shared["Shared Contracts (src/shared)"]
        Sim["Deterministic Movement Sim"]
        Proto["Typed WS Protocol & Configs"]
    end

    subgraph Server["Authoritative Server (Node.js)"]
        WSGW["WS Gateway (Rate-Limited)"] --> Rooms["Room Manager & 25 Hz GameWorld"]
        Rooms --> Systems["Systems (Combat, Threat, Perks, Spatial Hash, Bots, Boss)"]
        APIRouter["HTTP API Router & Better Auth"] --> Services["Domain Services (Auth, Shop, Battle Pass, Rewards)"]
        Rooms --> Services
        Services --> Repo["IStorageRepository (Postgres / SQLite / Memory)"]
    end

    WSClient <--> WSGW
    APIFetch <--> APIRouter
    Pred -. uses .-> Sim
    Rooms -. uses .-> Sim
```

### Engineering Highlights

- **Authoritative 25 Hz Simulation (`TICK_DT = 40 ms`)** — Server owns combat resolution, enemy AI, boss state machines, threat tables, perk procs, and rewards. A spatial hash grid (`128`-unit cells) powers collision queries and Area-of-Interest (`AOI_RADIUS = 1600`) snapshot filtering for up to 30 concurrent players per room.
- **Low-Latency Networking** — Shared movement simulation (`src/shared/sim/`) enables client-side input prediction with server reconciliation, while remote entities render smoothly through a `100 ms` interpolation buffer.
- **Modular Domain Systems** — `src/server/index.ts` acts as a clean composition root wiring isolated systems (`src/server/systems/`), boss modules (`src/server/boss/`), micro-event handlers (`src/server/microEvents/`), and perk registries (`src/server/perks/`).
- **Hardened HTTP & WebSocket Layer** — Origin allow-listing, reverse-proxy-aware client IP resolution, per-IP connection/join/message rate limits, payload size caps, WebSocket heartbeat timeouts, and graceful shutdown handling.
- **Pluggable Transactional Storage** — `IStorageRepository` abstracts persistence across three drivers (`postgres`, `sqlite`, `memory`), supporting SQL migrations in `supabase/migrations/` and idempotent batched reward writes.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Language** | TypeScript 5.6 (ESM, `strict: true`, `noUnusedLocals`, `noUnusedParameters`) |
| **Backend** | Node.js 22+, native `node:http`, `ws`, `pg`, `better-auth` |
| **Frontend** | Vanilla TypeScript, HTML5 2D Canvas, Web Audio API, Vite 5 |
| **Persistence** | PostgreSQL (Supabase-compatible pooler + SQL migrations), SQLite, In-Memory |
| **Testing** | Vitest 2 (`tests/` — 25 test suites covering simulation, networking, storage & security) |

---

## Project Structure

```text
.
├── AGENTS.md                 # Engineering conventions & project guidelines
├── .env.example              # Documented environment variables
├── supabase/migrations/      # Versioned PostgreSQL schema migrations
├── src/
│   ├── shared/               # Shared types, WS protocol, deterministic sim, modular configs
│   │   ├── config/           # Split domain configs (core, roles, enemies, boss, bots, perks, flow, events)
│   │   └── sim/              # Deterministic movement simulation shared by client & server
│   ├── server/               # Authoritative game server & HTTP/WS backend
│   │   ├── index.ts          # Composition root & graceful shutdown
│   │   ├── gameWorld.ts      # Fixed-timestep room simulation loop
│   │   ├── roomManager.ts    # Multi-room lifecycle & player routing
│   │   ├── systems/          # Combat, abilities, effects, movement, perks, threat, XP, stat pipeline, snapshots
│   │   ├── boss/             # Boss definitions, AI, attack patterns, scaling, run state & rewards
│   │   ├── bots/             # Role-aware bot brain, perception, steering, buddy matching & population
│   │   ├── microEvents/      # Modular arena event handlers
│   │   ├── perks/            # Role-specific & generic perk implementations
│   │   ├── spatial/          # Spatial hash partitioning
│   │   ├── services/         # Auth, shop, battle pass, rewards, guest progress & storage repositories
│   │   ├── api/              # REST API router & route modules
│   │   ├── http/             # Origin policy, rate limiters, cookies, IP parsing & static serving
│   │   └── ws/               # Hardened WebSocket gateway
│   └── client/               # Browser client
│       ├── net/              # WebSocket client, prediction, interpolation, auth & meta store
│       ├── render/           # Modular 2D Canvas renderer, FX, particles, trails & viewport
│       ├── audio/            # Procedural Web Audio synthesizer & scheduler
│       ├── input/            # Keyboard & mouse input sampling
│       ├── ui/               # HUD, boss bar, lobby, perk draft, shop, battle pass & auth modal
│       └── styles/           # Client stylesheets
└── tests/                    # Vitest unit, simulation, networking, UI & hardening suites
```

---

## Getting Started

### Prerequisites

- **Node.js 22+** and **npm**

### Quick Start (Zero External Dependencies)

Install dependencies and launch both the authoritative server (`:3001`) and the Vite dev server (`:5173`, proxying `/api` and `/ws`) using the in-memory storage driver:

```bash
npm ci
STORAGE_DRIVER=memory npm run dev
```

Open [http://localhost:5173](http://localhost:5173) in your browser.

### Local Persistence (SQLite or PostgreSQL)

- **SQLite (local file persistence):**
  ```bash
  STORAGE_DRIVER=sqlite npm run dev
  ```
- **PostgreSQL / Supabase:**
  1. Copy `.env.example` to `.env` and fill in `DATABASE_URL`, `DIRECT_URL`, and `BETTER_AUTH_SECRET` (generate via `openssl rand -base64 32`).
  2. Apply the SQL migrations in `supabase/migrations/` (or set `DB_AUTO_MIGRATE=true`).
  3. Start with `npm run dev`.

---

## Controls

| Action | Input |
| --- | --- |
| **Move** | `W` `A` `S` `D` or Arrow Keys |
| **Aim** | Mouse Cursor |
| **Primary Ability** | Left Mouse Button (`LMB`) |
| **Secondary Ability** | Right Mouse Button (`RMB`) or `Space` |

---

## Available Scripts

| Command | Description |
| --- | --- |
| `STORAGE_DRIVER=memory npm run dev` | Run backend (`tsx watch`) and Vite frontend concurrently with in-memory storage |
| `npm run build` | Run strict TypeScript typecheck (`tsc --noEmit`) and production client bundle (`vite build`) |
| `npm start` | Start the production server (`tsx src/server/index.ts`), serving API, WS, and built static assets |
| `npm test` | Run the full Vitest test suite (`vitest run`) |

---

## Configuration

All environment variables are documented in [`.env.example`](.env.example).

| Variable | Required | Description |
| --- | --- | --- |
| `STORAGE_DRIVER` | Optional | `postgres`, `sqlite`, or `memory` (auto-detected if omitted; production requires a durable DB) |
| `DATABASE_URL` | Postgres | Connection string (e.g., transaction-mode pooler on port `6543`) |
| `DIRECT_URL` | Optional | Direct/session-mode Postgres URL (port `5432`) used for migrations/DDL |
| `DATABASE_SSL_CA` | Optional | Path to a custom CA certificate for verified Postgres TLS |
| `BETTER_AUTH_SECRET` | Prod | Signing secret for Better Auth (min. 32 characters) |
| `BETTER_AUTH_URL` | Prod | Public base URL of the application |
| `ALLOWED_ORIGINS` | Optional | Comma-separated trusted origins for CORS and WebSocket origin checks |
| `TRUSTED_PROXIES` | Optional | Reverse-proxy trust (`true`, `false`, or comma-separated proxy IPs) |
| `DISCORD_CLIENT_ID` / `_SECRET` | Optional | Enables Discord OAuth login when both are set |
| `GOOGLE_CLIENT_ID` / `_SECRET` | Optional | Enables Google OAuth login when both are set |
| `RESEND_API_KEY` / `EMAIL_FROM` | Optional | Transactional email delivery via Resend (logs links to console when unset) |

---

## Testing & Quality Gates

The test suite (`tests/`) runs under Vitest without external database credentials (`STORAGE_DRIVER=memory` is selected automatically under Vitest) and covers:

- **Simulation & Game Systems** — movement physics, spatial hashing, combat, abilities, status effects, perks, micro-events, boss encounters, and bot behavior
- **Networking & Client** — protocol validation, client-side prediction/reconciliation, interpolation, HUD/UI logic, and visual FX triggers
- **Backend & Security** — HTTP/WS origin policies, rate limiting, session handling, storage repository parity, and scaling/performance regressions

Run the full verification pipeline before committing:

```bash
npm run build && npm test
```

---

## Production Checklist

- [ ] **Harden PostgreSQL TLS verification for production:** Local development may set `DATABASE_SSL_REJECT_UNAUTHORIZED=false` when connecting through a Supabase pooler whose CA is not in Node's default trust store (`SELF_SIGNED_CERT_IN_CHAIN`). Before deploying to production, download the provider CA certificate (Supabase Dashboard → Database → SSL Configuration), configure `DATABASE_SSL_CA=/path/to/prod-supabase.crt`, and remove `DATABASE_SSL_REJECT_UNAUTHORIZED`.
