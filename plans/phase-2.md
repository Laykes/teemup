# Phase 2: Modulares Gegner-Ökosystem (Klein, Mittel, Groß), Aggro-System, Skalierung & XP

## Kontext & Ziel der Phase
Aufbauend auf der modularen Struktur aus **Phase 1** erweitern wir das Spiel in **Phase 2** um isolierte, leicht anpassbare Systeme für Gegner, Aggro und XP-Drops. Die **KI-Mitspieler (Smart-Bots)** sind wegen ihres Umfangs in eine eigene **Phase 2b** ausgelagert.
1. **Deklarative Gegner-Konfiguration (`ENEMY_ARCHETYPES` in `src/shared/config.ts`):**
   - Neue Gegnertypen lassen sich später durch einen einzigen Eintrag in der Config hinzufügen.
   - **Klein (*Swarmer* im Außenring):** Alleine gut machbar, zum schnellen Einstieg.
   - **Mittel (*Bruiser / Spitter* im Mittelring):** Stärker, haben erste Spezialangriffe – alleine zäh, zu zweit optimal.
   - **Groß (*Goliath / Elite-Wächter* am Übergang zum Zentrum):** Massive HP, gefährliche Boden-Telegraphen (rote AoE-Zonen vor dem Einschlag) – erfordern **2 bis 3 Spieler (Tank + Heal/DD)**.
2. **Eigenständiges Aggro-/Threat-System (`src/server/systems/threatSystem.ts`):**
   - Jeder Gegner führt eine `threatTable` (`Map<playerId, threatValue>`), die über einen `onDamageDealt`-/`onHealApplied`-Hook in `combat.ts` gefüllt wird (keine direkten Aufrufe aus `abilitySystem`).
   - **Threat-Regeln (in `config.ts`):**
     - Schaden: `1×` Schadenswert; Tank-Fähigkeiten erzeugen **4×** Bedrohung.
     - Heilung: `0.5×` der *effektiven* Heilung (ohne Overheal), verteilt auf alle Gegner, die den geheilten Verbündeten gerade in ihrer `threatTable` haben.
     - Threat zerfällt um `10%/s`, wenn der Spieler außerhalb von `900` Einheiten ist; bei Tod wird der Eintrag gelöscht.
   - Der **Magnet-Spott (Ability 2)** setzt den Tank sofort an die Spitze der Aggro-Liste (`höchster Wert + 10%`); das „Zwingen für `3s`“ läuft weiterhin über den `TAUNT`-Effekt aus Phase 1 und hat Vorrang vor der Tabelle.
   - Im Canvas (`fxRenderer.ts`) sieht man eine **Aggro-Linie / Tether** vom Gegner auf sein aktuelles Ziel.
3. **Lokale Gegner-Skalierung & "Gier-Risiko" (`src/server/systems/xpSystem.ts`):**
   - HP und Schaden von Mittleren/Großen Gegnern skalieren mit der **Anzahl der aktiv beteiligten Kämpfer** – nicht mit der gesamten Arena und nicht durch bloßes Vorbeilaufen. Aktiv beteiligt ist, wer in den letzten `5s` in der `threatTable` stand ODER sich seit mindestens `1.5s` im Nahbereich (`< 350` Einheiten) des Gegners aufhält. Bots (Phase 2b) zählen mit Gewicht `BOT_SCALING_WEIGHT` (Standard `1.0`).
   - Beim Eintritt eines neuen Kämpfers wird `maxHp` erhöht und die aktuelle HP prozentual mitskaliert. Sinkt die Zahl der aktiven Teilnehmer für länger als `8s` (`scaleDownDelaySec: 8`), skaliert `maxHp` (und die aktuelle HP prozentual) wieder herunter; ist die `threatTable` komplett leer, erfolgt ein Leash-Reset auf Basiswerte. So ist Vorbeilaufen-Griefing ausgeschlossen.
   - **Tod (Entscheidung, in `config.ts` anpassbar):** Der Spieler verliert **50% seiner Run-XP**, die als leuchtende XP-Orbs am Todesort fallen. Sein Level wird entsprechend neu berechnet; Perks oberhalb des neuen Levels werden in umgekehrter Wahl-Reihenfolge entfernt (LIFO, ab Phase 3). Respawn nach `3s` im Außenring.
   - **Fairer Corpse-Run:** Todes-Orbs sind in den ersten `15s` (`corpseRunProtectionSec: 15`) exklusiv für den verstorbenen Spieler (`droppedByPlayerId`) reserviert und können erst danach von anderen menschlichen Spielern aufgesammelt werden (Bots ignorieren fremde Todes-Orbs dauerhaft). Orbs verschwinden nach `60s`.

---

## Zu erstellende / anzupassende Module

### 1. Shared Config & Types (`src/shared/types.ts` & `src/shared/config.ts`)
- `EnemyTier = 'SMALL' | 'MEDIUM' | 'LARGE' | 'BOSS'`
- `ENEMY_ARCHETYPES` in `src/shared/config.ts`: Enthält Spawn-Ring (`minRadius`, `maxRadius`), Ziel-Dichte, Basis-HP, Speed, Schaden, XP-Drop und Spezialfähigkeit pro Tier.
- `THREAT_CONFIG`, `SCALING_CONFIG` (`perParticipant: 0.25`, `proximityRadius: 350`, `proximityDwellSec: 1.5`, `participantWindowSec: 5`, `scaleDownDelaySec: 8`), `XP_CONFIG` (`deathDropRatio: 0.5`, `corpseRunProtectionSec: 15`, `orbLifetimeSec: 60`, XP-Kurve siehe Phase 3).
- Erweiterung von `EnemyNetState` (`tier`, `name`, `targetPlayerId`, `tauntedUntil`, `castProgress`).
- Neuer Typ `XpOrbNetState` (`id`, `x`, `y`, `value`, `radius`, `droppedByPlayerId?`, `protectedUntil?`).
- Neue Nachricht `minimap { players[], largeEnemies[] }` mit `5 Hz` (arenaweit, stark reduzierte Felder).

### 2. Server-Systeme (`src/server/systems/`)
- **`src/server/systems/threatSystem.ts`**:
  - Reine Hilfsfunktionen `addThreat(enemy, playerId, amount)`, `applyTaunt(enemy, tankId, duration)`, `decayThreat(enemy, players, dt)` und `selectTarget(enemy, players)`; Registrierung als Hook in `combat.ts`.
- **`src/server/systems/enemySystem.ts`** (Ausbau des Phase-1-Moduls):
  - Verwaltet das Nachspawnen nach Zonen-Dichte, die lokale Skalierung (`1 + Math.max(0, participants - 1) * 0.25`) sowie das Angriffsverhalten von `SMALL`, `MEDIUM` und `LARGE` Gegnern (inkl. aufladender roter Boden-Telegraphen `HazardZone` bei `LARGE` Elites; Telegraph-Dauer mindestens `0.8s`, damit Ausweichen fair ist).
- **`src/server/systems/xpSystem.ts`**:
  - Spawnt XP-Orbs bei Gegner-Kills und Spielertoden, berechnet das magnetische Ansaugen und triggert Level-Ups bzw. Level-Verlust.

### 3. Client-Renderer & HUD-Module (`src/client/render/` & `src/client/ui/`)
- **`src/client/render/entityRenderer.ts`**: Zeichnet `SMALL` (Dreiecke/Hexagone), `MEDIUM` (gepanzerte Formen) und `LARGE` (massive Oktagon-Elites mit Cast-Ring).
- **`src/client/render/fxRenderer.ts`**: Zeichnet XP-Orbs (eigene Todes-Orbs hervorgehoben), rote wachsende Gefahrenzonen (`HazardZone`) und Aggro-Linien zwischen Elite-Gegnern und ihrem Fokus-Spieler.
- **`src/client/ui/hudUi.ts`**: Ergänzt die runde **Minimap** (zeigt Ringe, Mitspieler und Große Gegner) sowie die XP-Leiste und das Respawn-Banner.

---

## Akzeptanzkriterien & Verifikation (Definition of Done)
1. `npm run build` und `npm test` laufen fehlerfrei durch.
2. `threatSystem.ts`, `enemySystem.ts` und `xpSystem.ts` sind als eigenständige Module unter `src/server/systems/` implementiert und hängen sich über Hooks in `combat.ts` ein.
3. Im Außenring spawnen kleine Gegner, im Mittelring mittlere und nahe dem Zentrum große Elite-Gegner mit Boden-Telegraphen.
4. **Unit-Tests:** Threat-Berechnung (Tank-Faktor `4×`, Heil-Threat, Zerfall), `selectTarget` mit und ohne `TAUNT`, Skalierungsformel, Level-Neuberechnung nach Tod.
5. **Headless-Test:** Tank-Spott wechselt nachweisbar das `targetPlayerId` von Gegnern auf den Tank; ein verstorbener Spieler lässt 50% seiner XP als Orbs fallen und erhält sie beim Aufsammeln zurück.
