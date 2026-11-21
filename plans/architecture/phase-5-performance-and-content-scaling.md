# Refactor Phase 5: Performance-Skalierung, Render/Audio-Split & Codebase-Hygiene (P2)

> **Einsatz als Chat-Prompt:** Kopiere diese Datei komplett in einen neuen Chat. Ideal nach Abschluss von Phase 1–4, bevor viele neue Skins, NPC-Archetypen und Boss-Mechaniken (z. B. viele kleine AoEs & Labyrinth-Wellen) hinzukommen.

## Kontext & Ziel der Phase

Bei volleren Räumen (viele Spieler + Bots + Gegner + Projektile + viele kleine Boss-AoEs laut Roadmap in [notes.md](../../notes.md)) gibt es sowohl im **25-Hz-Server-Tick** als auch im **60-Hz-Client-Renderer & WebAudio-Engine** messbare GC- und CPU-Engpässe. Zudem lohnt sich vor der Erweiterung um zahlreiche neue Skins und NPC-Varianten die saubere Aufteilung der großen prozeduralen Render-/Audio-Dateien und der letzten verbleibenden Bot-/Lifecycle-Schulden.

### Verifizierte Hotspots aus dem Audit

#### Server-Tick-Loop (25 Hz)
1. **Überflüssige SpatialHash-Rebuilds & String-Key-GC (`src/server/gameWorld.ts:548, 590, 599, 615`, `src/server/spatial/spatialHash.ts:24, 48, 53`):**
   - `gameWorld.ts:590` baut beide SpatialHashes direkt nach Input-Dequeue neu auf, obwohl sich zwischen `L549` und `L590` nichts bewegt hat.
   - `SpatialHash` allokiert bei jedem Insert/Probe Template-Strings `` `${cx},${cy}` `` sowie bei jedem `queryRadius()` ein neues `Set<string>()` + Array → hunderte Kurzzeit-Objekte pro 40-ms-Tick.
2. **`O(N×M)`-Scans pro Tick:**
   - `snapshotBuilder.ts:188, 216, 239, 271-272`: Berechnet `getWorldBossState` und `getMicroEventNetState` pro menschlichem Spieler neu (statt 1x pro Tick), scannt alle Projektile/Zonen/XP-Orbs linear pro Spieler und iteriert in `pruneBallisticVisibility` (`L54-60`) in `O(H²)`.
   - `bots/perception.ts:98, 112, 138`: Läuft aktuell **jeden Tick** für jeden Bot (nicht gestaffelt wie `brain.ts`!) und sortiert pro Bot pro Tick 4 frische Arrays.
   - `threatSystem.ts:176-181`: Jeder `applyHeal` scannt alle `world.enemies` linear.
   - `xpSystem.ts:134-147`: XP-Sharing scannt alle `world.players` statt `playerSpatialHash`.
   - `enemySystem.ts:69-85, 121-132`: Scannt pro non-SMALL-Gegner alle Spieler und zählt Archetypen mehrfach pro Tick.
3. **`bots/idleBehavior.ts` (854 LOC Monolith) & `bots/state.ts` (341 LOC):**
   - `idleBehavior.ts` bündelt 4 Idle-Modi, Escort, AFK-Roam und Aim-Panning; `bots/state.ts` mischt reine State-Typen mit Arena-Roaming-Heuristiken (`collectAfkHumans`, `pickNextRoamTarget`).

#### Client-Renderer (60 Hz) & WebAudio
1. **4x redundante `playerMap`-Allokation pro Frame:** `GameRenderer.render()` (`renderer.ts:117-152`) lässt 4 Unterfunktionen (`renderTetherLines`, `renderAggroLines`, `updateAndRenderPlayerTrails`, `renderPlayers`) jeweils ein eigenes `new Map<string, PlayerNetState>()` bauen.
2. **Kein Viewport-Frustum-Culling & teures `ctx.shadowBlur`:** Alle Entities/Zonen/Orbs im 1600-px-AOI-Radius werden ungecullt gezeichnet; `shadowBlur` (8–25 px) ist auf fast jedem Gegner, Spieler, Skin, Schild, Hit-Flash und dem 3200-px-Außenring aktiv (sehr teuer auf Software-/Mobile-GPUs, besonders bei vielen kleinen Boss-AoEs!).
3. **Per-Frame-Allokationen in Interpolation, Prediction & Partikeln:**
   - `EntityInterpolator.getInterpolatedView` (`interpolation.ts:145-257`) klont bei 60 Hz alle Spieler/Gegner/Arrays neu; `ClientPrediction.reconcile` (`prediction.ts:126`) ruft `structuredClone` bei 25 Hz auf.
   - `FxRenderer` nutzt `O(n)` `.shift()`/`.splice()` auf Partikel-Arrays (`fxRenderer.ts:240-255, 281, ...`).
4. **Fehlendes HiDPI / `devicePixelRatio`-Scaling (`renderer.ts:57-60`):** Retina-Displays rendern unscharf (Achtung: `InputManager` und `HudUi` rechnen aktuell mit CSS-Pixeln = `canvas.width` — das muss sauber entkoppelt werden!).
5. **WebAudio-Node-Cleanup & Snapshot-Churn (`soundEngine.ts:184-239, 1245-1361`):**
   - `StereoPannerNode` / `GainNode` / `BiquadFilterNode` werden nach Sound-Ende nicht via `onended` getrennt.
   - `syncWorldState` ruft bei jedem 25-Hz-Snapshot `setTargetAtTime` 2x auf und allokiert ein neues `Set<string>()`, auch wenn sich Flow/Phase nicht geändert haben.
6. **Große prozedurale Dateien & Lifecycle-Hygiene:**
   - `entityRenderer.ts` (1.303 LOC) → aufteilen vor vielen neuen Skins/NPCs.
   - `fxRenderer.ts` (1.269 LOC) → trennen in Partikel/Trails/MicroEvent-Visuals.
   - `soundEngine.ts` (1.376 LOC) → Synth-Patches extrahieren.
   - Fehlende `destroy()`-Methoden (`InputManager`, `GameRenderer`, UI-Komponenten) und `noUnusedLocals: false` / `noUnusedParameters: false` in `tsconfig.json:14-15` verdecken toten Code.

---

## Architektur-Zielbild

1. **Schnelle Server-Simulation mit minimaler GC:**
   - `SpatialHash`: Ganzzahl-Cell-Keys (z. B. `((cx + 32768) << 16) | (cy + 32768)` als `number`), wiederverwendbare Query-Scratch-Sets/Arrays (oder Callback-basierte `forEachInRadius`), doppelten Rebuild in `gameWorld.ts:590` streichen.
   - `snapshotBuilder.ts`: Gemeinsamen `TickSnapshotSharedContext` (`worldBoss`, `microEvent`, einmalige `pruneBallisticVisibility`) **1x pro Tick** bauen und an `buildSnapshotForPlayer` übergeben.
   - `bots/perception.ts`: Wahrnehmung nur im Takt der Bot-Entscheidungen (gestaffelt) bzw. mit günstiger Kurz-Aktualisierung für unmittelbare Gefahren; `bots/idleBehavior.ts` in klare Strategien (`idleProfiles.ts`, `idleStationary.ts`, `idleRoam.ts`) und `bots/roaming.ts` (aus `bots/state.ts`) gliedern.
   - `xpSystem.ts` & `threatSystem.ts`: SpatialHash statt Volltabellen-Scans nutzen.
2. **Smooth 60-Hz-Client-Render & -Audio:**
   - `GameRenderer`: eine wiederverwendete `Map<string, PlayerNetState>` pro Frame + `ViewportBounds` (`minX, maxX, minY, maxY` + Padding) durchreichen für Frustum-Culling in `EntityRenderer` und `FxRenderer`.
   - `shadowBlur` auf Massen-Entities (Swarmer, kleine AoEs, Partikel, Projektile) durch günstige konzentrische Alpha-Ringe/Fill-Glows ersetzen (nur gezielt für Boss/Hero-Elemente oder vorgerenderte Offscreen-Sprites).
   - Partikel-Updates mit Swap-Remove statt `.splice()`/`.shift()`; `EntityInterpolator` ohne unnötige 60-Hz-Deep-Copies.
   - Sauberes `devicePixelRatio`-Scaling in `GameRenderer` (mit expliziter `getCssViewport()`-Methode für `InputManager` & `HudUi`, sodass Maus-Aim und Buff-Bar pixelgenau bleiben).
   - `SoundEngine`: `onended`-Disconnect aller kurzlebigen Nodes; `syncWorldState` dirty-gecheckt.
3. **Skalierbare Content-Struktur & TypeScript-Hygiene:**
   - `src/client/render/entityRenderer.ts` aufteilen in `projectilesVisuals.ts`, `enemyVisuals.ts`, `playerSkinVisuals.ts`, `statusAuraVisuals.ts` + schlanken Orchestrator `entityRenderer.ts` (macht neue Skins & NPCs extrem einfach).
   - `src/client/render/fxRenderer.ts` aufteilen in `particleSystem.ts`, `trailSystem.ts`, `microEventVisuals.ts` + `fxRenderer.ts`.
   - `src/client/audio/soundEngine.ts`: deklarative/modulare `soundPatches.ts` herausziehen.
   - `destroy()`-Lifecycle auf `InputManager`, `GameRenderer` und UI-Modulen; ungenutzten Code bereinigen und `noUnusedLocals: true` / `noUnusedParameters: true` in `tsconfig.json` aktivieren.

---

## Betroffene Dateien

- **Server:**
  - `src/server/spatial/spatialHash.ts`
  - `src/server/gameWorld.ts`
  - `src/server/systems/snapshotBuilder.ts`
  - `src/server/systems/threatSystem.ts`, `xpSystem.ts`, `enemySystem.ts`
  - `src/server/bots/perception.ts`, `update.ts`, `state.ts`, `idleBehavior.ts` → `bots/idle/*` & `bots/roaming.ts`
- **Client:**
  - `src/client/render/renderer.ts`, `mapRenderer.ts`, `entityRenderer.ts` (+ neue Split-Module), `fxRenderer.ts` (+ neue Split-Module)
  - `src/client/net/interpolation.ts`, `prediction.ts`
  - `src/client/audio/soundEngine.ts` (+ `soundPatches.ts`)
  - `src/client/input/inputManager.ts`, `src/client/main.ts`
- **Config & Tests:**
  - `tsconfig.json` (`noUnusedLocals: true`, `noUnusedParameters: true`)
  - `tests/spatialHash.test.ts`, `tests/visualFx.test.ts`, `tests/gameFeelAndFlow.test.ts`, `tests/perks.test.ts`, `tests/prediction.test.ts`

---

## Konkrete Umsetzungsschritte

1. **Server-Performance-Pass:**
   - `SpatialHash` auf numerische Cell-Keys + optimierte Radius-Queries umstellen (`tests/spatialHash.test.ts` um negative Koordinaten & Randfälle erweitern).
   - Redundanten Rebuild `gameWorld.ts:590` entfernen (verifizieren, dass `tests/simulation.test.ts`, `tests/combat.test.ts`, `tests/perks.test.ts` identisch grün bleiben).
   - `snapshotBuilder`: `createTickSnapshotContext(world)` 1x vor der Player-Schleife in `gameWorld.ts:619` erstellen und durchreichen.
   - `xpSystem` & `threatSystem` auf SpatialHash umstellen; `bots/perception` staffeln.
   - `bots/idleBehavior.ts` & `bots/state.ts` sauber aufteilen.
2. **Client-Render- & Audio-Pass:**
   - `GameRenderer`: `playerMap` 1x pro Frame füllen und an `FxRenderer`/`EntityRenderer` übergeben; Viewport-Bounds berechnen und fürs Culling nutzen.
   - `shadowBlur`-Nutzung auf hochfrequenten Entities reduzieren (visuellen Neon-Look durch geschichtete Alpha-Shapes erhalten).
   - Partikel-Arrays in `FxRenderer` auf Swap-Remove umstellen.
   - HiDPI (`window.devicePixelRatio`, gecappt auf z. B. `2`) sauber in `GameRenderer` implementieren und sicherstellen, dass `InputManager` (Aim-Berechnung) & `HudUi` (Buff-Bar-Position) weiterhin CSS-Pixel verwenden.
   - `SoundEngine`: `onended`-Cleanup für Oscillator/BufferSource/Gain/Panner ergänzen; `syncWorldState` nur bei geänderter `flowIntensity`/`overdriveActive` auf AudioParams schreiben.
3. **Content-Module aufteilen & TS-Strictness aktivieren:**
   - `entityRenderer.ts`, `fxRenderer.ts` und `soundEngine.ts` in die oben genannten Teilmodule splitten (alle von `tests/visualFx.test.ts` & `tests/gameFeelAndFlow.test.ts` importierten Exports erhalten oder Tests sauber anpassen).
   - `destroy()`-Methoden für Event-Listener ergänzen.
   - Toten Code bereinigen und in `tsconfig.json` `noUnusedLocals: true` sowie `noUnusedParameters: true` einschalten (`tsc --noEmit` muss mit 0 Fehlern bestehen).

---

## Nicht-Ziele

- Keine Änderungen an Gameplay-Balance, Spielregeln oder Persistenz/Auth.
- Kein Wechsel von Canvas 2D auf WebGL/PixiJS — Canvas 2D reicht mit Culling + reduziertem `shadowBlur` für dieses Spiel völlig aus.

---

## Akzeptanzkriterien & Verifikation (Definition of Done)

1. `npm run build` (`tsc --noEmit && vite build` mit aktiviertem `noUnusedLocals` & `noUnusedParameters`) und `npm test` laufen komplett fehlerfrei durch.
2. **Performance-Verifikation:**
   - Der 60s-Headless-Stresstest (`tests/perks.test.ts`) bleibt deutlich unter dem Budget (`< 10 ms/tick`, messbar schneller als vorher).
   - Neuer Test/Benchmark für `SpatialHash` mit negativen und großen Koordinaten bestätigt exakte Treffer ohne String-Key-Kollisionen.
   - `GameRenderer` baut `playerMap` nur noch 1x pro Frame; `SoundEngine` ruft `setTargetAtTime` bei unverändertem Flow-State nicht erneut auf.
3. **HiDPI- & Aim-Check:** Bei simuliertem `devicePixelRatio = 2` stimmen Maus-Aim-Vektor (`InputManager`) und Spieler-Buff-Bar-Koordinaten (`HudUi`) exakt mit der gerenderten Spielerposition überein.
4. **Saubere Modulgrößen:** Keine verbleibende Datei über ~600 LOC mit gemischten Verantwortlichkeiten; neue Skins/NPCs lassen sich isoliert in `playerSkinVisuals.ts` bzw. `enemyVisuals.ts` hinzufügen.
