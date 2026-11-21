# Refactor Phase 3: Server-Simulations-Bugs, Stat-Pipeline & System-Grenzen (P0/P1)

> **Einsatz als Chat-Prompt:** Kopiere diese Datei komplett in einen neuen Chat. Alle Dateipfade, Zeilennummern, Bugs, Ziel-Interfaces und Verifikationsschritte sind enthalten.

## Kontext & Ziel der Phase

Bevor neue **Bossvariationen** (viele kleine AoEs, Labyrinth-Welle), neue **NPC-Varianten**, der **Account-Talent-Tree** und der **Account-Rollen-XP-Pool** eingebaut werden, sollten alle verifizierten Simulations-/State-Leak-Bugs behoben und die eng gekoppelten Server-Subsysteme sauber entflochten werden.

### Verifizierte P0-Simulations-Bugs aus dem Audit
1. **Kaputte Cache-Invalidierung zwischen `effectSystem` und `perkSystem`:**
   - `effectSystem.ts:42, 64` setzt nur `entity.effectsDirty = true` (nicht `statsDirty`).
   - `getEffectModifiers(player)` setzt `entity.effectsDirty = false` (`src/server/systems/effectSystem.ts:146`).
   - In `abilitySystem.ts:638-641` (sowie `combat.ts:163` und `snapshotBuilder.ts:281 → 304`) wird `getEffectModifiers(player)` **direkt vor** `getPlayerStats(player)` aufgerufen. `getPlayerStats()` (`src/server/systems/perkSystem.ts:137-147`) prüft aber `!player.effectsDirty`!
   - **Folge:** Wenn `OVERCHARGE`, `HASTE` oder `CDR` neu angewendet wird oder abläuft, liefert `getPlayerStats` einen **veralteten `cachedStats`-Block** (fehlende oder hängende `attackSpeedMul`/`cooldownMul`), bis sich zufällig `hp` oder `flow` ändert.
   - Zusätzlich invalidiert `player.cachedStatsHp === player.hp` (`perkSystem.ts:141`) den kompletten `StatBlock` bei **jedem** Schaden/Heal für alle Spieler — obwohl nur `tank_bloodlust` von `hp` abhängt.
2. **Doppelte Event-Broadcasts auf ruhigen Ticks (`src/server/systems/snapshotBuilder.ts:164-165`):**
   - `const eventSource = world.events.length > 0 ? world.events : world.lastTickEvents;`
   - Sobald Tick `T` Events erzeugt und Tick `T+1` keine Events hat, werden sämtliche Events von Tick `T` ein zweites Mal an alle Clients gesendet (doppelte Damage-Numbers, FX, Sounds, Projectile-Spawns).
3. **Boss-Reward-Idempotency-Guard ausgehebelt (`src/server/boss/rewards.ts:74-81`, `boss/combatHook.ts:69-70`):**
   - `if (cb && (!world.bossState.rewardCallbackInvoked || onRewardPlayersBatchCallback))`: Sowohl `boss/combatHook.ts:70` als auch `boss/ai.ts:25` übergeben `world.onRewardPlayersBatch` explizit → `|| onRewardPlayersBatchCallback` ist immer truthy und setzt den Doppel-Reward-Schutz außer Kraft. Zudem prüft `boss/combatHook.ts:69` nicht auf `runPhase === 'BOSS_FIGHT'`.
4. **State-Leaks bei `GameWorld.removePlayer` & `decayThreat`:**
   - `GameWorld.removePlayer()` (`src/server/gameWorld.ts:261-263`) löscht nur `this.players.delete(playerId)`. Threat (`clearPlayerThreat`), SpatialHash, eigene Zonen/Projektile, `microEventState.active.participantIds` und `bossState.lastQualifiedHumans` behalten tote Referenzen.
   - `decayThreat()` (`src/server/systems/threatSystem.ts:54-75`) löscht aus `threatTable`, aber **nie** aus `enemy.lastThreatAt` → unbegrenztes Memory-Leak auf langlebigen Eliten.
   - `RoomManager.removePlayer()` (`src/server/roomManager.ts:135-137`) hält den letzten leeren Raum endlos auf 25 Hz aktiv (inkl. voller Bot-KI, Gegner-Spawns und Boss-Zyklen bei 0 Spielern).
5. **Weitere verifizierte Gameplay-Bugs:**
   - **Bots greifen tote Leichen an:** `bots/roles/ddBehavior.ts:24-25`, `tankBehavior.ts:22-23`, `healBehavior.ts:48-49` prüfen nicht `!decision.targetEnemy.dead` zwischen gestaffelten Decision-Ticks (`bots/update.ts:100-127`).
   - **`world.bossConfig` in Boss-Attacken ignoriert:** `boss/attacks/heavyCrush.ts:66-67`, `voidPulse.ts:37-38`, `coreShieldPylons.ts:32, 45, 51-57` lesen das globale `BOSS_CONFIG` statt `world.bossConfig`.
   - **Arena-Reset leakt ballistische Projektile im Client:** `boss/runState.ts:24-27` ruft `world.projectiles.clear()` direkt statt `destroyProjectile()` → keine `projectile_destroy`-Events an Clients.
   - **`SWARM_FRENZY` zählt irrelevante Kills auf der ganzen Map:** `microEventSystem.ts:1103-1108` inkrementiert `active.killsCount++` ohne Prüfung auf Event-Zugehörigkeit (`spawnedEnemyIds` oder Distanz zur Zone).
   - **Stale SpatialHash nach Tank-Pull & Enemy-Movement:** `abilitySystem.ts:356-357` verschiebt Gegner beim Tank-Pull ohne SpatialHash-Update; `boss/spawn.ts:35` erzeugt Boss-IDs nicht über `nextEntitySeq`; `queuePlayerInput` (`gameWorld.ts:316-320`) zählt verworfene Inputs bei voller Queue als angenommen.

### Architektur-Reibungspunkte (P1)
- **Undichte Querverbindungen:**
  - `xpSystem.ts:7` & `microEventSystem.ts:15` importieren `isPlayerAfk` aus `bots/buddyMatcher.ts`.
  - `enemySystem.ts:8, 113-116` importiert `syncBossShieldState` direkt aus `boss/attacks/coreShieldPylons.ts` (dupliziert `boss/combatHook.ts:65-68`).
  - `snapshotBuilder.ts:23, 331` importiert `getTetherTargetId` direkt aus `perks/heal/tether.ts` und hardcodiert `RIFT_RUNNER` (`L102`).
  - `gameWorld.ts:614-616` hardcodiert `if (this.microEventState.active?.kind === 'RIFT_RUNNER')`.
  - `boss/attacks/coreShieldPylons.ts:67-76` (`coreShieldPylonsAttack`) ist totes Interface-Gerüst (in keinem `phaseDef.attackIds` gelistet).
- **Monolithen & God-Objekte:**
  - `src/server/systems/microEventSystem.ts` (1.111 LOC): 3 Event-Modi + AI + Scheduling + Net-Serialisierung + CombatHook in einer Datei.
  - `src/server/systems/perkSystem.ts` (509 LOC): mischt Shop-Run-Boosts, globale Stat-Aggregation (`getPlayerStats`), Perk-Drafts und Perk-Hooks.
  - `ServerPlayer` (`src/server/entities.ts:19-84`): 65+ flache Felder quer durch 9 Domänen + fragiles Parallel-Array `pendingDrafts` / `pendingDraftEpicFlags`.
  - Duplizierte Helfer: `avgLevel` (3x in `boss/`), Boss-Scaling (4x in `boss/`), Boss-/Pylon-Löschschleife (2x), `leavingAfk` (4x in `bots/`), `isForeignDeathOrb` vs. `canPlayerCollectOrb`.

---

## Architektur-Zielbild

1. **Fehlerfreie Stat-Pipeline (`src/server/systems/statPipeline.ts`):**
   - Aus `perkSystem.ts` herausgelöst als zentrale Stelle für Spieler-Stats (Basis-Rolle → Perks → Champion-Stacks → Run-Boosts → Flow → Status-Effekte → *später einfach erweiterbar um Talent-Tree & Rollen-XP!*).
   - `EffectEntity` bekommt einen monotonen Zähler `effectsVersion: number` (erhöht bei jedem `addEffect`/Ablauf/Remove in `effectSystem.ts`). `statPipeline` vergleicht `player.cachedStatsEffectsVersion === player.effectsVersion` — völlig unabhängig davon, ob `getEffectModifiers()` vorher `effectsDirty` zurückgesetzt hat.
   - HP-Abhängigkeit wird nur getriggert, wenn der Spieler tatsächlich einen HP-abhängigen Perk aktiv hat (z. B. `tank_bloodlust`).
2. **Modulares MicroEvent-Subsystem (`src/server/microEvents/`):**
   - Analog zu `src/server/boss/` und `src/server/perks/`:
     - `types.ts` (`MicroEventHandler`-Interface + typsichere Discriminated Union statt Kitchen-Sink `ActiveMicroEventRuntime`)
     - `handlers/riftRunner.ts`, `handlers/swarmFrenzy.ts`, `handlers/overchargeShrine.ts`
     - `index.ts` (Scheduling, Lifecycle, CombatHook, Net-Serialisierung)
   - `src/server/systems/microEventSystem.ts` wird entfernt oder auf einen minimalen Übergangs-Export reduziert (alle Aufrufer direkt umstellen und alte Datei löschen!).
3. **Saubere Grenzen & Single Source of Truth:**
   - `isPlayerAfk` lebt im Kern (`src/server/playerLifecycle.ts`) statt in `bots/buddyMatcher.ts`.
   - `GameWorld` kapselt Lifecycle-Methoden sauber: `removePlayer(id)` räumt alle Subsysteme auf; `clearArenaEntities()` (genutzt von `boss/runState.ts`) nutzt `destroyProjectile()` statt `projectiles.clear()`.
   - `tetherTargetId` wird als explizites Feld auf `ServerPlayer` (bzw. `player.combatLinks`) gepflegt, statt dass `snapshotBuilder` ein einzelnes Perk-Modul importiert.
   - Pylon-Tod läuft ausschließlich über den Boss-CombatHook (kein direkter Import `enemySystem.ts → boss/attacks/coreShieldPylons.ts`).
   - Gemeinsame Hilfsfunktionen statt Duplikaten: `boss/scaling.ts` (`computeAvgPlayerLevel`, `computeBossParticipantScale`, `cleanupBossEntities`), gemeinsame `canPlayerCollectOrb` für `xpSystem` & `bots/perception`, gemeinsamer `isLeavingAfkBuddy`-Helper in `bots/`.
4. **Leerer letzter Raum pausiert sauber:**
   - `RoomManager` überspringt `room.step(TICK_DT)` für Räume mit `getHumanPlayerCount() === 0` (oder räumt den Raum nach kurzer Grace-Period ab, sodass beim nächsten Join ein frischer Raum startet — bestehende Tests in `tests/phase2.test.ts` / `tests/phase5.test.ts` dabei beachten!).

---

## Betroffene Dateien

- **Fix & Refactor:**
  - `src/server/systems/effectSystem.ts` (`effectsVersion`)
  - `src/server/systems/statPipeline.ts` *(neu)* & `src/server/systems/perkSystem.ts` (verschlankt auf Drafts + Perk-Hooks)
  - `src/server/systems/snapshotBuilder.ts` (entfernt `lastTickEvents`-Fallback & `tether`-Import)
  - `src/server/systems/threatSystem.ts` (`decayThreat` räumt `lastThreatAt` auf)
  - `src/server/systems/enemySystem.ts` (entfernt `coreShieldPylons`-Import)
  - `src/server/systems/xpSystem.ts` (`isPlayerAfk` aus `playerLifecycle.ts`)
  - `src/server/systems/abilitySystem.ts` (SpatialHash-Update nach Tank-Pull)
  - `src/server/gameWorld.ts` (`removePlayer`-Cleanup, `clearArenaEntities()`, `queuePlayerInput`-Rückgabewert, `RIFT_RUNNER`-Sonderfall über Handler-Flag lösen)
  - `src/server/playerLifecycle.ts` (`isPlayerAfk` aufnehmen)
  - `src/server/roomManager.ts` (keine sinnlose 25-Hz-Simulation für leere Räume)
  - `src/server/boss/rewards.ts`, `combatHook.ts`, `runState.ts`, `spawn.ts`, `ai.ts`, `state.ts`, `attacks/heavyCrush.ts`, `attacks/voidPulse.ts`, `attacks/coreShieldPylons.ts`
  - `src/server/microEvents/*` *(neu, ersetzt `src/server/systems/microEventSystem.ts`)*
  - `src/server/bots/roles/ddBehavior.ts`, `tankBehavior.ts`, `healBehavior.ts`, `bots/perception.ts`, `bots/buddyMatcher.ts`, `bots/update.ts`
  - `src/server/entities.ts` (`effectsVersion`, `tetherTargetId`, `pendingDrafts: Array<{ choices: string[]; isEpic: boolean }>` statt Parallel-Arrays; Sub-Records wo ohne übermäßigen Churn sauber möglich)

---

## Konkrete Umsetzungsschritte

1. **P0-Korrektheitsfixes zuerst (mit gezielten Regressionstests):**
   - `effectsVersion` in `EffectEntity`/`effectSystem.ts` einführen und in `getPlayerStats()` prüfen (Test: `OVERCHARGE`/`CDR` anwenden → `getEffectModifiers(player)` aufrufen → `getPlayerStats(player)` muss **sofort** aktualisierte `attackSpeedMul`/`cooldownMul` liefern; beim Ablauf ebenfalls sofort zurückspringen).
   - `snapshotBuilder.ts:164-165`: `lastTickEvents`-Fallback entfernen, direkt `world.events` verwenden (prüfen, ob ein bestehender Test `buildSnapshotForPlayer` nach `step()` aufruft — falls ja, sauber lösen: z. B. Snapshot-Aufruf innerhalb `step()` nutzt `world.events`, explizite Test-Helfer lesen `world.lastTickEvents` oder `buildSnapshotForPlayer` akzeptiert optional `events = world.events`).
   - `boss/rewards.ts:75`: Guard auf `if (cb && !world.bossState.rewardCallbackInvoked)` korrigieren; in `boss/combatHook.ts:69` `world.bossState.runPhase === 'BOSS_FIGHT'` prüfen.
   - `GameWorld.removePlayer`: `clearPlayerThreat`, `playerSpatialHash` entfernen, owned Zones/Projectiles bereinigen, aus `microEventState.active.participantIds` und `bossState.lastQualifiedHumans` entfernen.
   - `threatSystem.ts`: `enemy.lastThreatAt.delete(playerId)` in `decayThreat` ergänzen.
   - `boss/attacks/*`: überall `world.bossConfig` statt globalem `BOSS_CONFIG` nutzen; `boss/spawn.ts` über `world.allocateEntityId('boss')` (via `nextEntitySeq`).
   - `boss/runState.ts`: über `world.clearArenaEntities()` zurücksetzen, sodass `destroyProjectile` Events emittiert.
   - `bots/roles/*`: `!decision.targetEnemy.dead`-Check in DD, Tank und Heal ergänzen.
   - `SWARM_FRENZY`: `onKill` prüft `active.spawnedEnemyIds.has(enemy.id)` oder Distanz zur Zone.
   - `RoomManager`: leere Räume (0 Humans) nicht weiter ticken lassen.
2. **Stat-Pipeline & Entkopplung:**
   - `statPipeline.ts` aus `perkSystem.ts` extrahieren; HP-Cache-Check nur noch bei aktiven HP-skalierenden Perks.
   - `isPlayerAfk` nach `playerLifecycle.ts` ziehen; alle 4 `bots/*`- und `systems/*`-Imports aktualisieren.
   - `enemySystem.ts → coreShieldPylons.ts`, `snapshotBuilder.ts → tether.ts` und totes `coreShieldPylonsAttack` entfernen.
   - Duplikate in `boss/` (`avgLevel`, Boss-Scaling, Pylon-Cleanup) und `bots/` (`leavingAfk`, `canPlayerCollectOrb`) zusammenführen.
3. **`microEventSystem.ts` → `src/server/microEvents/` zerlegen:**
   - Sauberes `MicroEventHandler`-Interface (`onStart`, `onTick`, `onKill`, `onEnd`, `serialize`, `requiresPostTickSpatialRebuild?`).
   - Alle 3 Event-Typen in eigene Dateien unter `src/server/microEvents/handlers/` verschieben.
   - `ActiveMicroEventRuntime` typsicher pro Event-Art schneiden (Discriminated Union).

---

## Nicht-Ziele (bleibt für spätere Phasen)

- Keine `SpatialHash`-Interna-Optimierung oder Bot-Perception-Taktung — das kommt in **Phase 5**.
- Keine Client-UI- oder Render-Umbauten — das kommt in **Phase 4 & 5**.
- Keine neuen Bosse, NPCs oder Talent-Tree-Logik — diese Phase schafft das saubere Fundament dafür.

---

## Akzeptanzkriterien & Verifikation (Definition of Done)

1. `npm run build` und `npm test` laufen komplett fehlerfrei durch (inkl. des 60s-Headless-Stresstests in `tests/perks.test.ts`).
2. **Neue Regressionstests für alle P0-Bugs:**
   - `effectSystem` + `statPipeline`: `getEffectModifiers()` gefolgt von `getPlayerStats()` liefert bei neuem und abgelaufenem `OVERCHARGE`/`CDR`/`HASTE` sofort korrekte Stats.
   - `snapshotBuilder`: Ein ruhiger Tick nach einem Event-Tick sendet **keine** duplizierten Events.
   - `boss/rewards`: Mehrfacher Aufruf von `distributeBossRewards` (auch mit explizit übergebenem Callback) feuert `onRewardPlayersBatch` genau **1x** pro Boss-Kill.
   - `GameWorld.removePlayer`: Entfernt Player-Referenzen aus Threat-Tables (`threatTable` & `lastThreatAt`), owned Zones/Projectiles und MicroEvent-Teilnehmern.
   - Bots greifen nach dem Tod eines Gegners zwischen Decision-Ticks keinen toten Gegner weiter an.
   - Boss-Attacken respektieren `options.bossConfig`-Overrides.
   - `SWARM_FRENZY` zählt keine weit entfernten, fremden Kills.
3. **Architektur-Check:**
   - Keine Imports mehr von `systems/*` → `bots/*`, `enemySystem.ts` → `boss/attacks/*` oder `snapshotBuilder.ts` → `perks/*`.
   - `microEventSystem.ts` (1.111 LOC) ist vollständig durch `src/server/microEvents/` abgelöst.
