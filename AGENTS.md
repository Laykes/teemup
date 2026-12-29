# Trinity Arena (`teemup`)

Cooperative MMO-roguelite for the browser (roles: Tank, Healer, Damage Dealer) with an authoritative Node.js/WebSocket server and a TypeScript/Vite client.

## Package Manager & Commands

- **Always use `npm`** (`package-lock.json` is the only lockfile — do not create `pnpm` or `yarn` lockfiles).
- **Install dependencies:** `npm ci`
- **Dev server (backend `:3001` + Vite `:5173` with `/api` & `/ws` proxy):**
  `STORAGE_DRIVER=memory npm run dev`
- **Typecheck & production build:** `npm run build` (`tsc --noEmit && vite build`)
- **Tests:** `npm test` (`vitest run`)
- **Completion check:** Always run `npm run build && npm test` before finishing any change and verify everything passes.

## Environment & Secrets (Local & Cloud VM)

- For development without Postgres, **remote/cloud VMs**, and tests, set `STORAGE_DRIVER=memory` (or `sqlite`) so the server, client, and full test suite run without Supabase credentials.
- All optional production, auth, OAuth, and DB variables are documented in `.env.example`.
- Never commit `.env`, credentials, or `.agents/mcp_config.json`.

## Project Structure

- `src/shared/` — Shared types, protocol (`protocol.ts`), movement simulation (`sim/`), perks, cosmetics, and modular configs (`config/*.ts`, re-exported via `config.ts`). Keep client/server contracts synchronized here.
- `src/server/` — Authoritative game server:
  - `index.ts` (composition root), `gameWorld.ts`, `roomManager.ts`, `entities.ts`, `playerLifecycle.ts`
  - `systems/` (combat, abilities, effects, enemies, movement, perks, threat, XP, stat pipeline, snapshots)
  - `boss/` (AI, attacks, boss definitions, scaling, rewards, run state)
  - `bots/` (bot AI, roles, names, steering, population)
  - `microEvents/` & `perks/` (modular event handlers and role-scoped perk implementations)
  - `services/`, `api/`, `http/`, `ws/` (auth, storage repositories, shop, battle pass, HTTP/WS gateway)
- `src/client/` — Browser client:
  - `render/` (2D Canvas renderer, visuals, particles, trails, viewport)
  - `net/` (WebSocket client, prediction, interpolation, auth & meta store)
  - `ui/` & `styles/` (HUD, lobby, perk draft, shop, battle pass, auth modal)
  - `audio/` & `input/`
- `tests/` — Vitest test suite (`environment: 'node'`). Back every new feature or bug fix with tests in the corresponding suite (`boss.test.ts`, `combat.test.ts`, `hudUi.test.ts`, `storage.test.ts`, etc.).

## Conventions

- **ESM + Strict TypeScript** (`"type": "module"`, `strict: true`, `noUnusedLocals`, `noUnusedParameters`): use `.js` extensions on relative imports (matching the existing codebase).
- **Extend modularly:** Add new bosses, attacks, perks, micro-events, and config values in their dedicated domain modules (`src/server/boss/`, `src/server/perks/`, `src/shared/config/`) instead of bloating `gameWorld.ts` or `index.ts`.
- For web UI or rendering changes (when a browser is available), quickly verify against the dev server using `STORAGE_DRIVER=memory npm run dev`.
