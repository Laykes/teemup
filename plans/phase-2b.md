# Phase 2b: Modulares Smart-Bot-System, Dynamische Slot-Auffüllung & Trinity-Buddy-Logik

## Kontext & Ziel der Phase
Aufbauend auf **Phase 1 & 2** bekommt die Arena KI-Mitspieler, damit sie auch mit wenigen echten Spielern lebendig ist und jede Rolle sofort sinnvolle Partner hat. Die Bot-KI ist der umfangreichste Einzelteil des Projekts und wird deshalb **in drei Stufen** gebaut, die jeweils für sich lauffähig sind.

**Grundprinzip:** Bots sind ganz normale Spieler-Entitäten ohne Socket. Sie erzeugen pro Tick ein virtuelles `PlayerInput`, das durch **exakt denselben Pfad** läuft wie menschliche Inputs (`movementSystem`, `abilitySystem`, `combat.ts`). Bots haben keine Sonderrechte (keine Wallhacks über den Interest-Radius hinaus, gleiche Cooldowns).

---

## Funktionsumfang
1. **Auto-Fill bis `MIN_ARENA_POPULATION` (Standard `10`):**
   - Solange weniger als 10 menschliche Spieler in der Arena sind, füllt der Server die restlichen Slots mit Bots auf (Namen aus einer Namensliste, verteilt über die Ringe, ausgewogene Rollenverteilung).
   - Betritt ein Mensch den Raum, verlässt ein **ungebundener** Bot die Arena (nicht im Kampf: läuft aus dem Sichtfeld und despawnt); verlässt ein Mensch den Raum, rückt ein Bot nach.
   - **Kennzeichnung:** Config-Flag `SHOW_BOT_TAG` (Standard `true`) zeigt ein dezentes Bot-Symbol am Namen. Grund: Spielervertrauen und Transparenz, besonders sobald in Phase 5 echtes Geld im Spiel ist.
2. **Rollen-Synergie ("Trinity-Buddy-Logik"):** Bots achten auf die Rolle von echten Spielern in ihrer Nähe:
   - Spielt ein Mensch **HEAL**, schließen sich ihm bevorzugt ein **TANK-Bot** und ein **DD-Bot** an, damit der Heiler sofort spannende Kämpfe zum Heilen hat.
   - Spielt ein Mensch **TANK** und pullt einen mittleren/großen Gegner, kommen nahe **DD- und HEAL-Bots** zur Unterstützung dazu.
   - Spielt ein Mensch **DD**, spottet ein nahegelegener **TANK-Bot** die Elite-Gegner für ihn und ein **HEAL-Bot** hält die Gruppe am Leben.
   - Ungebundene Bots ziehen eigenständig in 2er/3er-Gruppen durch Außen- und Mittelring.
3. **Progression wie Menschen:** Bots sammeln reguläre XP-Orbs (sowie ihre eigenen Todes-Orbs, ignorieren in `perception.ts` aber grundsätzlich Todes-Orbs anderer Spieler, um menschliche Corpse-Runs niemals zu stören), steigen auf, verlieren beim Tod 50% ihrer XP, wählen ab Phase 3 automatisch Perks (gewichtet nach Rollen-Synergie). Bots erhalten **niemals** Boss-Tokens oder Season-XP (Phase 4/5).

---

## Architektur (`src/server/bots/` + `src/server/systems/botSystem.ts`)

```text
src/server/bots/
├── perception.ts    # Was sieht der Bot? Spatial-Hash-Abfrage im AOI_RADIUS → BotPerception (Gegner, Verbündete, HazardZones, Orbs)
├── brain.ts         # Utility-AI: bewertet Ziele und wählt einen Zustand
├── steering.ts      # Seek / Flee / Arrive / Orbit / Separation / Hazard-Avoidance → Bewegungsvektor
├── roles/
│   ├── tankBehavior.ts  # Elites anspotten, sich zwischen Gegner und Gruppe stellen
│   ├── healBehavior.ts  # Verletzte priorisieren, Overcharge bei Gruppen-Schaden, Abstand halten
│   └── ddBehavior.ts    # Kiten, Fokus auf Tank-Ziel bzw. niedrige HP, Dash zum Ausweichen
├── buddyMatcher.ts  # Weist Bots komplementären Menschen zu (Trinity-Buddy-Logik)
└── names.ts         # Namensliste
```

- **Zustände des Gehirns:** `ROAM`, `FOLLOW_BUDDY`, `ENGAGE`, `KITE`, `DODGE`, `SUPPORT_ALLY`, `COLLECT_ORBS`, `RETREAT`.
- **Takt:** Entscheidung (`brain.ts`) mit `5 Hz`, gestaffelt über die Bots verteilt; Steering und Input-Erzeugung jeden Tick.
- **Menschlichkeit:** Reaktionsverzögerung (`150–300ms`), Zielungenauigkeit (Streuung abhängig von Entfernung), gelegentliches Zögern – alles in `BOT_CONFIG` einstellbar, mit Schwierigkeitsstufen.
- **`botSystem.ts`** (Orchestrator): Auto-Fill/Despawn, ruft pro Bot `perception → brain → roleBehavior → steering` auf und schreibt das Ergebnis als `PlayerInput` in denselben Input-Puffer wie Menschen.
- **Performance-Budget:** Bot-KI für 10 Bots `≤ 2ms` pro Tick (wird im Tick-Log gemessen).

---

## Umsetzungs-Stufen
1. **2b.1 – Basis-Bots:** Auto-Fill/Despawn, `ROAM`, `ENGAGE` (nächster Gegner), `DODGE` (HazardZones verlassen), `COLLECT_ORBS`, `RETREAT` bei niedrigen HP. Alle Rollen nutzen nur Ability 1.
2. **2b.2 – Rollen-Verhalten:** `tankBehavior`, `healBehavior`, `ddBehavior` inkl. Ability 2; Bots bilden untereinander 2er/3er-Gruppen.
3. **2b.3 – Trinity-Buddy-Logik:** `buddyMatcher.ts` bindet Bots an Menschen mit komplementärer Rolle (max. 2 Bots pro Mensch), Bindung löst sich bei großer Entfernung oder wenn der Mensch den Raum verlässt.

---

## Zu erstellende / anzupassende Module
- **`src/shared/config.ts`**: `MIN_ARENA_POPULATION`, `SHOW_BOT_TAG`, `BOT_SCALING_WEIGHT`, `BOT_CONFIG` (Reaktionszeit, Zielstreuung, Entscheidungsrate, Schwierigkeitsstufen).
- **`src/shared/types.ts`**: `PlayerNetState.isBot: boolean`.
- **`src/server/systems/botSystem.ts`** und **`src/server/bots/*`** wie oben.
- **`src/client/render/entityRenderer.ts`**: Bot-Symbol am Namen, wenn `SHOW_BOT_TAG` aktiv.

---

## Akzeptanzkriterien & Verifikation (Definition of Done)
1. `npm run build` und `npm test` laufen fehlerfrei durch.
2. Bot-Logik ist vollständig in `src/server/bots/` und `src/server/systems/botSystem.ts` gekapselt; Bots laufen nachweisbar durch denselben Input-Pfad wie Menschen.
3. **Unit-Tests:** `steering.ts` (Hazard-Avoidance verlässt Zone), `brain.ts` (Zustandswahl bei niedrigen HP → `RETREAT`), `buddyMatcher.ts` (HEAL-Mensch bekommt TANK + DD).
4. **Headless-Tests:**
   - Mit 1 menschlichem Spieler hält der Raum stabil `10` Teilnehmer; mit 12 Menschen sind `0` Bots aktiv.
   - Ein menschlicher `HEAL` hat innerhalb von `30s` simulierter Zeit einen `TANK`- und einen `DD`-Bot im Umkreis von `500`.
   - Bots stehen nach Telegraph-Ende in `≥ 80%` der Fälle außerhalb der `HazardZone`.
5. Tick-Log zeigt Bot-KI-Laufzeit `≤ 2ms` bei 10 Bots.
