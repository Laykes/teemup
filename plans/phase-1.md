# Phase 1: Projekt-Fundament, Modulare Architektur, Multiplayer-Kern & die 3 Klassen (DD, HEAL, TANK)

## Kontext & Ziel der Phase
Wir entwickeln ein minimalistisches 2D-Top-Down Multiplayer-Browsergame (im Stil von *agar.io* / *slither.io*, aber mit MMO-Holy-Trinity-Rollen und Roguelite-Elementen).
**Wichtige Architektur-Richtlinie für alle Phasen:**
Alle Systeme müssen **funktional, schlank und strikt modular** aufgebaut werden (klare Trennung von Verantwortlichkeiten, saubere Interfaces, leicht austauschbare Module). Statt riesiger monolithischer Dateien wird jedes System (Physik, Klassen-Abilities, Gegner, Perks, Boss, Account/Shop, Rendering-Layer) in eigene, überschaubare Module gekapselt, damit man das Spiel später problemlos erweitern, balancen oder auf mehrere Räume/Server skalieren kann.

In **Phase 1** entsteht das spielbare, modulare Grundgerüst:
1. TypeScript-Projekt mit Vite (Frontend) und einem autoritativen Node.js-WebSocket-Server (`ws`).
2. Vor dem Spielstart gibt man seinen **Namen** ein und wählt eine **Rolle (`DD`, `HEAL`, `TANK`)**.
3. Man spawnt als minimalistischer 2D-Blob in einer großen runden Arena (Ring-Zonen: Außenring, Mittelring, Boss-Krater im Zentrum).
4. **Steuerung für den "Tunnel-Modus":** Bewegung per `WASD`, Zielen per Mauszeiger. `Linksklick` (Ability 1) und `Rechtsklick`/`Leertaste` (Ability 2) unterstützen **Hold-to-Spam** (gedrückt halten feuert automatisch auf Cooldown).
5. Erste Basis-Gegner (*Swarmer*) im Außenring, damit man die beiden Fähigkeiten jeder Klasse sofort testen kann (minimales `enemySystem.ts`, wird in Phase 2 ausgebaut).
6. **Kern-Infrastruktur, auf der alle späteren Phasen aufbauen:** Netzwerkprotokoll, Client-Side Prediction, zentrale Kampf-Pipeline (`combat.ts`), Status-Effekt-System (`effectSystem.ts`) und Spatial Hash.

---

## Modulare Ordner-Architektur (Zielstruktur über alle Phasen)

```text
src/
├── shared/                  # Geteilte Logik & Konfiguration (Client + Server)
│   ├── types.ts             # Entitäts-Interfaces, Währungs-/Account-Typen
│   ├── protocol.ts          # Alle Client<->Server-Nachrichten (diskriminierte Unions) + Validierung
│   ├── config.ts            # Balancing-Werte (Rollen-Stats, Map-Radien, Tick-Rate) an 1 Ort
│   ├── sim/
│   │   └── movement.ts      # Reine Bewegungs-Physik (Server-Simulation + Client-Prediction nutzen denselben Code)
│   ├── perks.ts             # (Phase 3) Deklarative Perk-Registry (nur Metadaten)
│   └── cosmetics.ts         # (Phase 5) Shop-, Skin- & Battle-Pass-Katalog
├── server/                  # Authoritative Backend-Module
│   ├── index.ts             # HTTP (inkl. Auslieferung von dist/client) + WebSocket Entrypoint & Room-Routing
│   ├── roomManager.ts       # Verwaltet 1..N GameWorld-Instanzen (vorbereitet für Multi-Room-Skalierung)
│   ├── gameWorld.ts         # Schlanker Orchestrator für den 25-Hz-Tick einer Arena
│   ├── spatial/
│   │   └── spatialHash.ts   # Uniform-Grid für Kollisionen, AoE-Abfragen & Interest-Management
│   ├── systems/             # Isolierte Gameplay-Systeme (reine Funktionen / eigene Module)
│   │   ├── movementSystem.ts# Wendet shared/sim/movement.ts an, Map-Grenzen & Kollisionen
│   │   ├── combat.ts        # Zentrale Pipeline applyDamage()/applyHeal() + Hook-Registry + Kampf-Events
│   │   ├── effectSystem.ts  # Status-Effekte (Slow, Stun, Taunt, Shield, Mark, Haste, Overcharge …)
│   │   ├── abilitySystem.ts # Klassen-Fähigkeiten (DD, HEAL, TANK) & Projektil-Logik
│   │   ├── enemySystem.ts   # (Phase 1 minimal, Phase 2 voll) Spawning & KI-Verhalten
│   │   ├── threatSystem.ts  # (Phase 2) Aggro/Threat-Tabellen
│   │   ├── xpSystem.ts      # (Phase 2) XP-Orbs, Level-Ups, Tod-Drop
│   │   ├── botSystem.ts     # (Phase 2b) Orchestrierung & Auto-Fill der Smart-Bots
│   │   ├── perkSystem.ts    # (Phase 3) Level-Up, Draft & Hook-Dispatch an Perk-Module
│   │   └── bossSystem.ts    # (Phase 4) World-Boss Phasen, Collapse & Prestige
│   ├── bots/                # (Phase 2b) Bot-Gehirn: Wahrnehmung, Utility-Entscheidung, Steering, Rollen-Verhalten
│   ├── perks/               # (Phase 3) Ein Modul pro Perk (z. B. perks/dd/chain.ts)
│   ├── boss/                # (Phase 4) Boss-Definitionen & Attack-Handler
│   ├── api/                 # (Phase 5) Dünne HTTP-Routen unter /api/*
│   └── services/            # (Phase 5) Austauschbare Persistenz-, Auth-, Shop- & Battle-Pass-Services
│       ├── storageRepository.ts # Interface + SQLite-Implementierung (später leicht gegen Postgres tauschbar)
│       ├── authService.ts
│       ├── rewardService.ts
│       ├── shopService.ts
│       └── battlePassService.ts
└── client/                  # Modulare Frontend-Schichten
    ├── main.ts              # App-Bootstrap & State-Koordination
    ├── net/
    │   ├── socketClient.ts  # WebSocket-Kommunikation & Snapshot-Puffer
    │   ├── prediction.ts    # Client-Side Prediction + Reconciliation des eigenen Blobs
    │   └── interpolation.ts # Interpolation fremder Entitäten (Render-Delay)
    ├── input/
    │   └── inputManager.ts  # WASD + Maus-Aim + Hold-to-Spam Handler
    ├── render/
    │   ├── renderer.ts      # Haupt-Canvas-Pipeline & Kamera
    │   ├── mapRenderer.ts   # Ringe, Grid & Zonen
    │   ├── entityRenderer.ts# Blobs, Rollen-Rahmen, Skins, Gegner, Projektile
    │   └── fxRenderer.ts    # AoE-Zonen, Tether-Strahlen & Floating Combat Text
    └── ui/
        ├── lobbyUi.ts       # Name, Rollen-Auswahl & Account/Shop-Modal-Anbindung
        ├── hudUi.ts         # HP, Cooldowns, Minimap
        ├── perkDraftUi.ts   # (Phase 3) 3-Karten-Draft
        ├── bossHudUi.ts     # (Phase 4) Boss-Bar & Collapse-Banner
        ├── authUi.ts        # (Phase 5)
        ├── shopUi.ts        # (Phase 5)
        └── battlePassUi.ts  # (Phase 5)
tests/                       # Vitest: Unit-Tests der reinen Systeme + headless Simulations-Tests
```

---

## Technische Eckdaten & Konventionen
- **Stack:** Node.js, TypeScript, `ws` (WebSockets), Vite (Vanilla TypeScript + HTML5 Canvas), `tsx` + `concurrently`, `vitest`.
- **npm-Scripts:** `dev` (Server via `tsx watch` + Vite parallel), `build` (`tsc --noEmit` + `vite build`), `start` (Produktiv-Server, liefert `dist/client` statisch auf Port `3001` aus), `test` (`vitest run`).
- **Ports:**
  - Backend WebSocket + HTTP Server: Port `3001`
  - Vite Dev-Server: Port `5173` (proxied `/ws` und `/api` auf `http://localhost:3001`)
- **Tick-Rate:** Server simuliert mit **25 Hz** im **festen Zeitschritt** (`dt = 0.04s`, Accumulator-Loop mit Drift-Korrektur statt naivem `setInterval`). Ticks, die länger als `40ms` brauchen, werden geloggt. Client rendert mit **60 FPS** (`requestAnimationFrame`).
- **Welt-Geometrie (`src/shared/config.ts`):** Kreisförmige Map mit Radius `3200` Einheiten (Zentrum bei `0, 0`):
  - **Boss-Krater (Zentrum):** Radius `0` bis `700`
  - **Mittelring (Elites):** Radius `700` bis `1900`
  - **Außenring (Swarmer/Startzone):** Radius `1900` bis `3200` (Spieler spawnen bei Radius `~2400`).

---

## Netzwerk-Architektur (`src/shared/protocol.ts`)

### Nachrichten
- **Client → Server**
  - `join { name, role }` – Name wird serverseitig getrimmt, auf `16` Zeichen begrenzt und von Steuerzeichen bereinigt.
  - `input { seq, moveX, moveY, aimX, aimY, ability1, ability2 }` – mit fester Rate von **25 Hz** gesendet; `seq` ist streng monoton.
  - `ping { t }` – für RTT-Anzeige.
  - *(Phase 3)* `choose_perk { perkId }`
- **Server → Client**
  - `welcome { playerId, roomId, tickRate, configVersion }`
  - `snapshot { tick, ackSeq, self, players[], enemies[], projectiles[], zones[], events[] }` – `ackSeq` = letzter verarbeiteter Input des Empfängers; `events` enthält einmalige Ereignisse (Schadenszahlen, Tode, Ability-Casts).
  - `pong { t }`, `error { code, message }`

### Snapshot-Strategie
- Phase 1: JSON-Full-Snapshot für Spieler, Gegner und Zonen im Interest-Radius (`AOI_RADIUS = 1600` um den Spieler, Abfrage über den Spatial Hash). Minimap-Daten (Phase 2) separat mit `5 Hz`.
- **Event-basiertes Projektil-Syncing (Bandbreiten- & GC-Optimierung):** Rein ballistische/geradlinige Projektile (z. B. `DD` Plasma-Salve, `HEAL` Basis-Puls-Bolt) werden **nicht** in jedem 25-Hz-Snapshot über `projectiles[]` serialisiert, sondern einmalig beim Erzeugen als `ProjectileSpawnEvent { id, ownerId, x, y, vx, vy, radius, kind, ttl }` und beim Treffer/Ablauf als `ProjectileDestroyEvent { id, x, y }` in `events[]` gesendet und vom Client lokal weiterbewegt. Das Array `projectiles[]` im Snapshot wird nur für nicht-lineare/suchende Projektile (z. B. `HEAL` *Twin-Pulse* ab Phase 3) oder beim ersten Betreten des AOI genutzt.
- Das Protokoll ist so gekapselt, dass später Delta-Kompression oder ein Binärformat nur `protocol.ts`/`socketClient.ts` betrifft.

### Server-seitige Input-Validierung (Anti-Cheat-Basis)
- Bewegungsvektor auf Länge `≤ 1` clampen, Aim normalisieren, `NaN`/`Infinity` verwerfen.
- Höchstens `2×` Tick-Rate an Inputs pro Sekunde annehmen, Überschuss verwerfen. Pro Tick wird pro Spieler genau ein Input verarbeitet (bei Lücken wird der letzte wiederholt).
- Cooldowns, Treffer und Schaden berechnet **ausschließlich** der Server.

### Client-Side Prediction & Interpolation
- **Eigener Blob (`net/prediction.ts`):** Der Client wendet jeden Input sofort lokal mit `shared/sim/movement.ts` an und puffert ihn. Damit Bewegungs-Abilities (wie der *Phase-Dash* des `DD`) kein Rubberbanding verursachen, enthält der vorhergesagte Spieler-State aktive Bewegungs-Impulse (`dashVx`, `dashVy`, `dashUntil`), die sowohl vom Server als auch von `shared/sim/movement.ts` identisch ausgewertet werden. Bei jedem Snapshot: eigenen State auf Server-State setzen, alle Inputs mit `seq > ackSeq` erneut anwenden (Reconciliation); kleine Abweichungen weich ausgleichen statt springen.
- **Fremde Entitäten (`net/interpolation.ts`):** Rendern mit `100ms` Verzögerung, lineare Interpolation zwischen den zwei umliegenden Snapshots. Ballistische Projektile werden ab ihrem `ProjectileSpawnEvent` lokal mit `(vx, vy)` fortbewegt, bis `ttl` abläuft oder `ProjectileDestroyEvent` eintrifft.
- Schadens-/Heil-Effekte von Abilities werden **nicht** vorhergesagt (nur lokales Mündungsfeuer-/Cast-Feedback), Treffer kommen autoritativ vom Server.

---

## Kampf-Kern (Fundament für Phase 2–4)

### `src/server/systems/combat.ts` – Zentrale Kampf-Pipeline
**Jeder** Schaden und **jede** Heilung im Spiel läuft über diese zwei Funktionen – kein System verändert `hp` direkt:
- `applyDamage(world, { sourceId, targetId, amount, kind, isProc, procDepth })`
  1. Multiplikatoren anwenden (z. B. `MARK` → `+15%` erlittener Schaden, später Perk-Modifikatoren).
  2. Schild-Absorption (`SHIELD`-Effekt) vor HP.
  3. HP reduzieren, `DamageEvent` in `world.events` legen, ggf. Tod auslösen (`onDeath`).
  4. Registrierte Hooks `onDamageDealt` / `onDamageTaken` aufrufen – **nur wenn `procDepth < MAX_PROC_DEPTH`** (Config, Standard `1`). Folgeschaden aus Hooks wird mit `isProc: true, procDepth + 1` erzeugt → Procs können keine Endlosketten auslösen.
- `applyHeal(world, { sourceId, targetId, amount, isProc, procDepth })` – berechnet `effectiveHeal` und `overheal` getrennt, legt `HealEvent` ab, ruft `onHealApplied`-Hooks mit derselben Proc-Begrenzung auf.
- **Hook-Registry:** `registerCombatHook(name, fn)`. In Phase 1 leer; Phase 2 (Threat), Phase 3 (Perks) und Phase 4 (Boss-Contribution) registrieren sich hier, statt `combat.ts` zu ändern.

### `src/server/systems/effectSystem.ts` – Status-Effekte
- `StatusEffect { type, sourceId, magnitude, stacks, expiresAt, stackRule: 'REFRESH' | 'STACK' | 'MAX' }`
- Typen ab Phase 1: `SLOW`, `TAUNT`, `SHIELD`, `MARK`, `OVERCHARGE`. Vorgesehen für später: `STUN`, `HASTE`, `CDR`.
- API: `addEffect(entity, effect)`, `tickEffects(world, dt)` (entfernt abgelaufene), `getEffectModifiers(entity)` → `{ moveSpeedMul, attackSpeedMul, damageTakenMul, shieldAmount, tauntTargetId, stunned }`.
- Modifier werden pro Entität **gecacht** und nur bei Änderung (Dirty-Flag) neu berechnet.

### `src/server/spatial/spatialHash.ts`
- Uniform-Grid (Zellgröße `128`), einmal pro Tick neu aufgebaut.
- `queryRadius(x, y, r)`, `queryCone(...)` – genutzt für Projektil-Kollisionen, AoE, Taunt-Radius, Interest-Management und (Phase 2b) Bot-Wahrnehmung. Keine O(n²)-Schleifen über alle Entitäten.

---

## Zu erstellende Dateien in Phase 1

### 1. Projekt-Konfiguration
- **`package.json`** (Scripts siehe oben), **`tsconfig.json`**, **`vite.config.ts`** (mit Proxy für `/ws` und `/api`), **`vitest.config.ts`**.

### 2. Shared Types, Protokoll & zentrale Balancing-Konfiguration (`src/shared/`)
Alle Rollen-Werte liegen sauber getrennt in `src/shared/config.ts`, damit man später ohne Code-Suche am Balancing schrauben kann:
- `Role = 'DD' | 'HEAL' | 'TANK'`
- **Rollen-Konfiguration (`ROLE_CONFIGS`):**
  - `DD`: Rahmenfarbe `#ff2a55` (Neon-Rot), HP `110`, Speed `290`, Radius `22`
    - **Ability 1 (LMB - Plasma-Salve):** CD `0.18s`, schnelle rote Projektile in Mausrichtung.
    - **Ability 2 (RMB/Space - Phase-Dash & Schattenmine):** CD `2.2s`, kurzer Dash + hinterlässt am Startpunkt eine explodierende AoE-**Schattenmine**.
  - `TANK`: Rahmenfarbe `#00a8ff` (Neon-Blau), HP `260`, Speed `240`, Radius `28`
    - **Ability 1 (LMB - Schockwellen-Hieb):** CD `0.38s`, breiter Kurzrangen-Kegel vor dem Tank, verursacht Schaden, verlangsamt kurz (`SLOW`) und erzeugt hohe Aggro (ab Phase 2 über `threatSystem`).
    - **Ability 2 (RMB/Space - Magnet-Spott / Taunt-Nova):** CD `3.0s`, zieht nahe Gegner im Umkreis (`260px`) leicht zum Tank, zwingt sie für `3s` den Tank zu fokussieren (`TAUNT`-Effekt) und gewährt ein temporäres Absorptions-Schild (`SHIELD`, `+65`).
  - `HEAL`: Rahmenfarbe `#00ff88` (Neon-Grün), HP `135`, Speed `275`, Radius `23`
    - **Ability 1 (LMB - Puls-Bolt):** CD `0.24s`, grünes Projektil: Heilt getroffene Verbündete stark (und den Heiler leicht mit) oder schadet Gegnern und markiert sie kurz (`MARK`, `+15%` erlittener Schaden).
    - **Ability 2 (RMB/Space - Overcharge-Aura):** CD `2.8s`, grüne Heil-Nova um den Heiler, heilt alle Verbündeten im Radius sofort und gibt für `2.5s` einen **Overcharge-Buff** (`OVERCHARGE`: `+35%` Attack-Speed & `+20%` Move-Speed).
- `MAX_PROC_DEPTH`, `AOI_RADIUS`, `SPATIAL_CELL_SIZE`, `MAX_PLAYERS_PER_ROOM` ebenfalls in `config.ts`.
- `src/shared/protocol.ts` und `src/shared/sim/movement.ts` wie oben beschrieben.

### 3. Modulare Server-Systeme (`src/server/`)
- **`src/server/roomManager.ts`**: Verwaltet Spielräume (`GameWorld`-Instanzen) und weist neuen Spielern einen aktiven Raum zu; ist ein Raum voll (`MAX_PLAYERS_PER_ROOM` menschliche Spieler, Standard `30`), wird ein neuer eröffnet (ermöglicht späteres Multi-Room-Sharding ohne Umbau).
- **`src/server/gameWorld.ts`**: Hält den Welt-State (`players`, `enemies`, `projectiles`, `zones`, `events`) und ruft im Tick-Loop in fester Reihenfolge auf: Inputs übernehmen → `spatialHash` neu aufbauen → `effectSystem` → `movementSystem` → `abilitySystem` (nutzt `combat.ts`) → `enemySystem` → Snapshots versenden → `events` leeren.
- **`src/server/systems/movementSystem.ts`**: Spieler-/Projektil-Bewegung über `shared/sim/movement.ts`, Speed-Modifikatoren aus `effectSystem` und Kreis-Grenzen.
- **`src/server/systems/abilitySystem.ts`**: Kapselt die 6 Fähigkeiten (je 2 für `DD`, `HEAL`, `TANK`), Cooldowns (skaliert mit `attackSpeedMul`), Hold-to-Spam und Treffer-Erkennung über den Spatial Hash. Schaden/Heilung ausschließlich über `combat.ts`, Statusänderungen ausschließlich über `effectSystem.ts`.
- **`src/server/systems/enemySystem.ts` (minimal)**: Hält die *Swarmer*-Population im Außenring konstant; Zielwahl: `TAUNT`-Ziel, sonst nächster Spieler. Wird in Phase 2 erweitert.
- **`src/server/systems/combat.ts`, `src/server/systems/effectSystem.ts`, `src/server/spatial/spatialHash.ts`**: siehe Abschnitt „Kampf-Kern“.

### 4. Modularer Client (`src/client/`)
- Getrennte Module für Netzwerk (`net/socketClient.ts`, `net/prediction.ts`, `net/interpolation.ts`), Steuerung (`input/inputManager.ts`), UI (`ui/lobbyUi.ts`, `ui/hudUi.ts`) und Canvas-Rendering (`render/renderer.ts`, `render/mapRenderer.ts`, `render/entityRenderer.ts`, `render/fxRenderer.ts`).
- `inputManager.ts`: unterdrückt das Kontextmenü bei Rechtsklick auf dem Canvas und setzt bei `blur`/Fokusverlust alle gedrückten Tasten zurück (keine „klebenden“ Inputs).

---

## Akzeptanzkriterien & Verifikation (Definition of Done)
1. `npm install`, `npm run build` (`tsc --noEmit` ohne Fehler) und `npm test` laufen fehlerfrei durch.
2. Die Ordnerstruktur unter `src/shared`, `src/server/{systems,spatial}` und `src/client/{net,input,render,ui}` ist sauber getrennt angelegt.
3. **Unit-Tests (Vitest)** für: `shared/sim/movement.ts` (Grenzen, Speed-Modifikatoren), `combat.ts` (Schild-Absorption, `MARK`-Multiplikator, Proc-Tiefen-Begrenzung), `effectSystem.ts` (Ablauf & Stack-Regeln), `spatialHash.ts` (Radius-Abfrage) und Input-Validierung in `protocol.ts`.
4. **Headless-Simulations-Test:** Eine `GameWorld` mit je einem `DD`, `HEAL` und `TANK` wird `250` Ticks lang ohne Netzwerk simuliert; Swarmer nehmen Schaden und sterben, der `TANK`-Spott setzt `TAUNT` auf Gegner im Radius, der `HEAL`-Bolt heilt einen verletzten Verbündeten.
5. Im Browser kann man mit `DD`, `HEAL` und `TANK` beitreten, sich mit `WASD` ohne spürbare Eingabeverzögerung bewegen (Prediction aktiv, auch bei künstlicher Latenz von `100ms`), beide Fähigkeiten gedrückt halten (Hold-to-Spam) und erste Basis-Gegner im Außenring bekämpfen.
6. `npm run build && npm start` liefert das Spiel komplett über Port `3001` aus.
