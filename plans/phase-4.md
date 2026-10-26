# Phase 4: Modulare World-Boss-Engine, Raid-Mechaniken, World-Collapse & Prestige-Loop

## Kontext & Ziel der Phase
In **Phase 4** ergänzen wir das Spiel um ein eigenständiges **World-Boss- & Event-Modul (`src/server/systems/bossSystem.ts`)**.
Der Boss thront im Zentrum der Map (`Boss-Krater`, Radius `0..700`). Seine Angriffs-Muster sind als modulare Phasen/Attack-Handler aufgebaut, sodass man später problemlos weitere Bosse (z. B. *Frost-Titan*, *Void-Hydra*) hinzufügen oder rotieren lassen kann.

---

## Run-Ablauf (Pacing, alle Werte in `BOSS_CONFIG`)

```mermaid
stateDiagram-v2
    [*] --> FARMING
    FARMING --> BOSS_INCOMING: Run-Timer 8 min ODER Ø-Level der Arena ≥ 10
    BOSS_INCOMING --> BOSS_FIGHT: 30 s Ankündigung
    BOSS_FIGHT --> VICTORY_COLLAPSE: Boss besiegt
    BOSS_FIGHT --> DEFEAT_COLLAPSE: Enrage-Timer 6 min abgelaufen
    VICTORY_COLLAPSE --> FARMING: 15 s, Reset mit Belohnungen
    DEFEAT_COLLAPSE --> FARMING: 10 s, Reset ohne Belohnungen
```

- **`FARMING`:** Normales Spiel (Phase 1–3). Der Krater ist leer bzw. vom schlafenden Boss-Kern belegt.
- **`BOSS_INCOMING`:** Arenaweites Banner „OMEGA CORE ERWACHT IN 30s“.
- **`BOSS_FIGHT`:** Boss aktiv. Nach `6 min` folgt **Enrage** (der Void Pulse tötet alle im Krater) → `DEFEAT_COLLAPSE`. So endet jeder Run garantiert, ein Run dauert etwa `10–15 min`.
- **`VICTORY_COLLAPSE` – 15-sekündiges Victory-Frenzy & World-Collapse Event:**
  - Der Boss zerplatzt in einen gigantischen Regen aus XP-Orbs und **Boss-Tokens** + **Season-XP** (für alle menschlichen Spieler mit `bossContribution ≥ BOSS_MIN_CONTRIBUTION`).
  - Ein 15-Sekunden-Countdown läuft oben im HUD ab ("WORLD COLLAPSE IN 15s – VICTORY FRENZY!").
  - Danach setzt `bossSystem.ts` die Welt für den nächsten Run zurück (Spieler-Level auf `1`, Perks entfernt, Spawn im Außenring), **ABER**: Alle **qualifizierten Teilnehmer** des Boss-Kills (`bossContribution ≥ BOSS_MIN_CONTRIBUTION`, unabhängig davon, ob sie im Moment des Kills gerade tot sind) erhalten eine **Goldene Prestige-Krone (`crowns + 1`)** über ihrem Blob sowie einen stapelbaren **Champion-Segen**.
- **`DEFEAT_COLLAPSE`:** Gleicher Reset, aber ohne Tokens, Kronen oder Segen.
- Spieler, die während eines Collapse beitreten, spawnen direkt in den neuen Run.

### Champion-Segen & Kronen
- **Segen:** `+8%` Schaden/Heilung/HP pro Stack, **maximal `3` Stacks** (`CHAMPION_MAX_STACKS`), plus ein kostenloser Start-Perk auf Level 1 (nur einer, unabhängig von der Stack-Zahl). So bleibt der Vorteil spürbar, ohne dass Veteranen Neulinge dauerhaft überrollen.
- **Gültigkeit:** Kronen und Segen gelten **pro Sitzung im Raum** (weg beim Verlassen). Dauerhaft gespeichert wird ab Phase 5 nur `totalBossKills` als kosmetischer Zähler (z. B. Kronen-Varianten), kein Gameplay-Vorteil.
- **Bots** können Kronen und Segen erhalten (glaubwürdiges Spielgefühl), aber **nie** Tokens oder Season-XP.

---

## World-Boss Design: "OMEGA CORE" (Modulare Raid-Attacken)

Damit alle 3 Rollen (`TANK`, `HEAL`, `DD`) beim World-Boss glänzen müssen, führt das Boss-Modul 3 klare Mechaniken aus:
1. **Tank-Mechanik – *Heavy Crush / Tank-Buster*:**
   - Der Boss nimmt sein höchstes Aggro-Ziel ins Visier (Telegraph `1.2s`). Ohne Tank mit aktivem Schild/Blutrausch wird ein DD oder Heal extrem schwer getroffen.
2. **Heal-Mechanik – *Void Pulse (Arena-weiter AoE-Puls)*:**
   - Periodischer Schockwellen-Puls über den gesamten Krater. Heiler müssen mit **HoT-Zonen** und **Overcharge-Aura** gegenheilen.
3. **DD-Mechanik – *Core Shield & Pylon-Spawns*:**
   - Bei `65%` und `30%` HP beschwört der Boss *Shield-Pylons* am Rand des Kraters. Solange Pylonen stehen, ist der Boss zu `90%` schadensresistent. DDs müssen sie mit ihrem hohen AoE-/Single-Target-Burst zerstören. Schaden an *Shield-Pylons* zählt mit Faktor `1.5×` auf `bossContribution`, damit DDs für das Spielen der Mechanik belohnt statt bestraft werden.

Jede Attacke ist ein eigener Handler (`src/server/boss/attacks/*.ts`) mit `telegraph`, `execute`, `cooldown`; ein Boss ist eine Konfiguration aus Phasen und Attack-Handlern (`src/server/boss/bosses/omegaCore.ts`).

---

## Zu erstellende / anzupassende Module

### 1. Shared Types & Boss-Config (`src/shared/types.ts` & `src/shared/config.ts`)
- `BOSS_CONFIG` in `src/shared/config.ts`: Basis-HP, Skalierungsfaktor pro Teilnehmer im Krater (Bots mit `BOT_SCALING_WEIGHT`), Phasen-Schwellenwerte (`0.65`, `0.30`), `pylonContributionMultiplier: 1.5`, Spawn-Bedingungen (`runTimerSec: 480`, `avgLevelTrigger: 10`), `announceSec: 30`, `enrageSec: 360`, `BOSS_MIN_CONTRIBUTION` (`2%` der Boss-Max-HP als Äquivalent), `CHAMPION_MAX_STACKS: 3`, Token-Belohnung (`25 Boss-Tokens`) und Season-XP-Belohnung (`250 Season-XP`).
- `WorldBossState`: `runPhase` (`FARMING | BOSS_INCOMING | BOSS_FIGHT | VICTORY_COLLAPSE | DEFEAT_COLLAPSE`), `name`, `hp`, `maxHp`, `bossPhase`, `currentAttack`, `countdown`, `enrageAt`.
- Erweiterung von `PlayerNetState`:
  - `crowns: number` (Anzahl qualifizierter World-Boss-Kills in dieser Sitzung)
  - `bossContribution: number` (Summe aus Boss-Schaden, `1.5×` Schaden an *Shield-Pylons*, **effektiver** Heilung an Verbündeten im Boss-Krater – ohne Overheal – und vom Boss erlittenem Schaden)
  - `sessionBossTokensEarned: number`
  - `sessionSeasonXpEarned: number`

### 2. Server-Boss-System (`src/server/systems/bossSystem.ts` & `src/server/boss/`)
- Vollständig entkoppeltes Modul mit klarer Schnittstelle:
  - `updateRunState(world, dt)` (Zustandsautomat aus dem Diagramm oben)
  - `spawnWorldBoss(world, bossDefinition)`
  - `updateWorldBoss(world, dt)` (Steuert Phasenwechsel, Attack-State-Machine und Pylon-Spawns)
  - `recordBossContribution(player, amount)` – über einen Hook in `combat.ts` gefüttert, nicht aus anderen Systemen aufgerufen.
  - `triggerBossDefeated(world, onRewardPlayersBatchCallback)` (Startet den 15s `VICTORY_COLLAPSE`, übergibt alle qualifizierten **menschlichen** Spieler gesammelt als Array an den Callback für eine einzige atomare Sammel-Transaktion in Phase 5 und führt nach Ablauf den sauberen Arena-Reset mit Kronen-Vergabe durch).
  - `triggerEnrage(world)` → `DEFEAT_COLLAPSE`.

### 3. Client-Boss-UI & Rendering (`src/client/ui/bossHudUi.ts` & `src/client/render/entityRenderer.ts`)
- **`src/client/ui/bossHudUi.ts`**: Eigenes UI-Modul für die **World-Boss HP-Leiste** (oben mittig mit Phasen-Indikatoren und Enrage-Timer), das **Ankündigungs-Banner** sowie das **Victory-/Defeat-Collapse-Countdown-Banner**.
- **`src/client/render/entityRenderer.ts`**: Zeichnet den mehrschichtigen Boss-Kern im Zentrum, die Pylonen sowie die goldenen **Prestige-Kronen (`crowns`)** über den Spielern.

---

## Akzeptanzkriterien & Verifikation (Definition of Done)
1. `npm run build` und `npm test` laufen fehlerfrei durch.
2. Die komplette Boss- und Collapse-Logik ist modular in `src/server/systems/bossSystem.ts`, `src/server/boss/` und `src/client/ui/bossHudUi.ts` gekapselt.
3. **Unit-Tests:** Zustandsautomat (alle Übergänge inkl. Enrage), Contribution (Overheal zählt nicht), Qualifikation über `BOSS_MIN_CONTRIBUTION` (auch für tote Spieler), Segen-Obergrenze, Bots erhalten keine Tokens.
4. **Headless-Test:** Run mit verkürzten Timern: Boss erscheint, wird besiegt, `VICTORY_COLLAPSE` läuft `15s`, qualifizierte Spieler erhalten `sessionBossTokensEarned` + `crowns + 1`, die Runde wird sauber zurückgesetzt. Zweiter Run ohne Kill endet per Enrage in `DEFEAT_COLLAPSE` ohne Belohnungen.
