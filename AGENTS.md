# Trinity Arena (`teemup`)

Kooperatives MMO-Roguelite für den Browser (Rollen: Tank, Healer, Damage Dealer) mit autoritativem Node/WebSocket-Server und TypeScript/Vite-Client.

## Package Manager & Befehle

- **Immer `npm` verwenden** (`package-lock.json` ist das einzige Lockfile — keine `pnpm`- oder `yarn`-Lockfiles anlegen).
- **Dependencies installieren:** `npm ci`
- **Dev-Server (Backend `:3001` + Vite `:5173` inkl. `/api`- & `/ws`-Proxy):**
  `STORAGE_DRIVER=memory npm run dev`
- **Typecheck & Production-Build:** `npm run build` (`tsc --noEmit && vite build`)
- **Tests:** `npm test` (`vitest run`)
- **Abschluss-Check:** Vor Abschluss jeder Änderung immer `npm run build && npm test` ausführen und sicherstellen, dass alles grün ist.

## Umgebung & Secrets (lokal & Cloud-VM)

- Für Entwicklung ohne Postgres sowie für **Remote-/Cloud-VMs** und Tests `STORAGE_DRIVER=memory` (oder `sqlite`) setzen — damit laufen Server, Client und alle Tests ohne Supabase-Zugangsdaten.
- Alle optionalen Produktions-/Auth-/OAuth-/DB-Variablen sind in `.env.example` dokumentiert.
- Niemals `.env`, Zugangsdaten oder `.agents/mcp_config.json` committen.

## Projektstruktur

- `src/shared/` — Gemeinsame Typen, Protokoll (`protocol.ts`), Bewegungs-Simulation (`sim/`), Perks, Cosmetics und modulare Konfigurationen (`config/*.ts`, gesammelt über `config.ts`). Client/Server-Verträge hier synchron halten.
- `src/server/` — Autoritativer Game-Server:
  - `index.ts` (Composition Root), `gameWorld.ts`, `roomManager.ts`, `entities.ts`, `playerLifecycle.ts`
  - `systems/` (Combat, Abilities, Effects, Enemies, Movement, Perks, Threat, XP, Stat-Pipeline, Snapshots)
  - `boss/` (AI, Attacken, Boss-Definitionen, Scaling, Rewards, Run-State)
  - `bots/` (Bot-KI, Rollen, Namen, Steering, Population)
  - `microEvents/` & `perks/` (modulare Handler und Perk-Implementierungen nach Rolle)
  - `services/`, `api/`, `http/`, `ws/` (Auth, Storage-Repositories, Shop, Battle Pass, HTTP/WS-Gateway)
- `src/client/` — Browser-Client:
  - `render/` (2D-Canvas-Renderer, Visuals, Partikel, Trails, Viewport)
  - `net/` (WebSocket-Client, Prediction, Interpolation, Auth & Meta-Store)
  - `ui/` & `styles/` (HUD, Lobby, Perk-Draft, Shop, Battle Pass, Auth-Modal)
  - `audio/` & `input/`
- `tests/` — Vitest-Testsuite (`environment: 'node'`). Neue Features oder Bugfixes immer mit passenden Tests im jeweiligen Bereich (`boss.test.ts`, `combat.test.ts`, `hudUi.test.ts`, `storage.test.ts` etc.) absichern.

## Konventionen

- **ESM + Strict TypeScript** (`"type": "module"`, `strict: true`, `noUnusedLocals`, `noUnusedParameters`): Relative Imports mit `.js`-Endung schreiben (wie im bestehenden Code).
- **Modular erweitern:** Neue Bosse, Attacken, Perks, Micro-Events und Config-Werte in den jeweiligen Fachmodulen (`src/server/boss/`, `src/server/perks/`, `src/shared/config/`) ergänzen, statt `gameWorld.ts` oder `index.ts` aufzublähen.
- Bei Web-UI- oder Render-Änderungen (wenn ein Browser verfügbar ist) den Dev-Server mit `STORAGE_DRIVER=memory npm run dev` kurz prüfen.
