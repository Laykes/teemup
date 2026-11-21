# Architektur-Refactoring-Plan (Trinity Arena)

Dieser Ordner enthält den phasenweisen Refactoring-Plan als Vorbereitung auf die nächste Roadmap-Welle ([notes.md](../../notes.md): Stripe-Checkout, Account-Talent-Tree, Account-Rollen-XP, mehr Bosse/NPCs & Skins).

Jede Phase ist als **eigenständige Markdown-Datei** geschrieben, sodass du sie direkt 1:1 als Start-Prompt in einen neuen Chat einfügen kannst.

## Reihenfolge & Abhängigkeiten

| Phase | Datei | Priorität | Status | Wann erledigen? |
|---|---|---|---|---|
| **1** | [phase-1-persistence-and-db.md](./phase-1-persistence-and-db.md) | **P0** | `[x] Erledigt` | **Zwingend vor Stripe-Checkout, Talent-Tree & Rollen-XP** |
| **2** | [phase-2-security-and-server-hardening.md](./phase-2-security-and-server-hardening.md) | **P0** | `[x] Erledigt` | **Zwingend vor Stripe-Checkout & öffentlichem Playtest** |
| **3** | [phase-3-simulation-bugs-and-boundaries.md](./phase-3-simulation-bugs-and-boundaries.md) | **P0/P1** | `[x] Erledigt` | **Vor Talent-Tree, Rollen-XP, neuen Bossen & NPC-Varianten** |
| **4** | [phase-4-client-net-and-ui-foundation.md](./phase-4-client-net-and-ui-foundation.md) | **P0/P1** | `[x] Erledigt` | **Vor Checkout-UI, Talent-Tree-UI & neuen Skins** |
| **5** | [phase-5-performance-and-content-scaling.md](./phase-5-performance-and-content-scaling.md) | **P2** | `[x] Erledigt` | **Bei wachsenden Räumen & größerem Content-Katalog** |

## Hinweise zur Ausführung in neuen Chats

- **Immer eine Phase pro Chat** durchführen und am Ende mit `npm run build && npm test` verifizieren.
- Phasen **1 → 2** bauen leicht aufeinander auf (`storageRepository` + `server/index.ts`). Phasen **3** und **4** können nach Phase 1–2 in beliebiger Reihenfolge laufen. Phase **5** kommt zuletzt.
- Nach Abschluss einer Phase den Status hier auf `[x] Erledigt` setzen.
