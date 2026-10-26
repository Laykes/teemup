# Phase 3: Modulares Roguelite Level-Up System & "Overpowered" Klassen-Gimmicks

## Kontext & Ziel der Phase
Aufbauend auf **Phase 1, 2 & 2b** implementieren wir in **Phase 3** ein **datengetriebenes, leicht erweiterbares Perk-System**:
Jedes Mal, wenn ein Spieler ein Level aufsteigt, erhält er ein **non-blocking 3-Karten-Upgrade-Menü** (wählbar per Hotkeys `1`, `2`, `3` oder Klick mitten im Kampf).
Alle Perks werden deklarativ in `src/shared/perks.ts` registriert (nur Metadaten). Die Logik liegt in **einem Modul pro Perk** unter `src/server/perks/`, das sich über Hooks in `combat.ts` einhängt; `src/server/systems/perkSystem.ts` verteilt nur noch. Dadurch kann man später jederzeit neue Perks hinzufügen oder Werte anpassen, ohne den Kerncode von `GameWorld` oder eine zentrale Perk-Datei umbauen zu müssen.

---

## Level-Kurve & Draft-Regeln (`XP_CONFIG` / `PERK_CONFIG` in `src/shared/config.ts`)
- **XP-Kurve:** `xpForLevel(n) = round(40 * n^1.5)` (kumulativ), **Max-Level `20`**.
- **Mehrere Level-Ups auf einmal:** Drafts landen in einer Queue (`pendingDrafts`); es wird immer nur der vorderste angezeigt, der Rest als Zähler („+2“).
- **Kartenpool pro Draft:** 3 Karten aus den Rollen-Perks + generischen Perks; Rollen-Perks werden höher gewichtet (`ROLE_PERK_WEIGHT = 3`). Ausgereizte Perks (`maxStacks`) fallen aus dem Pool.
- **Generische Perks (Füller, für alle Rollen):** `gen_vitality` (`+10%` Max-HP), `gen_swift` (`+6%` Speed), `gen_power` (`+8%` Schaden/Heilung), `gen_haste` (`+7%` Attack-Speed), `gen_magnet` (`+25%` Sammelradius). So sind Drafts auch bei ausgereizten Rollen-Perks nie leer.
- **Perk-Verlust beim Tod:** siehe Phase 2 (LIFO-Entfernung oberhalb des neuen Levels).

---

## Die Klassen-Gimmicks (`PERK_REGISTRY` in `src/shared/perks.ts`)

### 1. DD-Perks (Rot – Fokus: AoE-Eskalation, Multi-Projektile, Speed & Krit)
1. **Explosive Rounds (`dd_aoe_splash`):** Normale Attacken (Ability 1) lösen beim Treffer eine rote AoE-Schockwelle aus (`35%` + `20%` pro Stack Flächenschaden).
2. **Split-Chamber (`dd_multishot`):** Feuert `+2` zusätzliche Projektile pro Stack in einem leichten Fächerwinkel.
3. **Chain-Lightning (`dd_chain`):** Treffer lassen Blitze auf bis zu `2` (+`1` pro Stack) nahe Gegner überspringen (jedes Ziel höchstens einmal pro Kette).
4. **Afterburner-Dash (`dd_dash_reset`):** Kills verkürzen den Cooldown von Ability 2 (Phase-Dash) um `1.0s` und vergrößern die hinterlassene Schattenmine um `+40%`.
5. **Apex Executioner (`dd_execute`):** `+40%` kritischer Schaden gegen Gegner unter `50%` HP + rote Krit-Blitze.

### 2. HEAL-Perks (Grün – Fokus: HoT-Bodenfelder, Überheilungs-Laser, Support-Buffs)
1. **Sanctuary Trail / HoT-Zone (`heal_hot_zone`):** Jede Heilung (Ability 1 & 2) hinterlässt am Zielort für `4.5s` ein leuchtend grünes **HoT-Feld (Heal-over-Time)** auf dem Boden, das alle Verbündeten darin jede Sekunde heilt.
2. **Blood-Priest Overheal (`heal_overheal_beam`):** Jede Überheilung auf einem Verbündeten mit vollen HP feuert automatisch einen grünen **Vergeltungs-Laser** auf den nächsten Gegner im Umkreis (`120%` der Heilung als Schaden).
3. **Guardian Tether (`heal_tether`):** Verbindet den Heiler automatisch per grünem Lichtstrahl mit dem nächsten verbündeten Spieler, heilt beide passiv und teilt `40%` aller Heilung.
4. **Chrono-Infusion (`heal_cdr_aura`):** Geheilte Verbündete erhalten `+30%` Cooldown-Reduktion und Feuerrate für `3s` (`HASTE`/`CDR`-Effekt über `effectSystem`).
5. **Twin-Pulse (`heal_multibolt`):** Ability 1 feuert 2 suchende Heil-/Schadens-Bolts gleichzeitig, die nach dem ersten Treffer einmal zum nächsten Verbündeten/Gegner abprallen.

### 3. TANK-Perks (Blau – Fokus: Blutrausch-Lifesteal, Dornen-Explosion, Gravitation & Koloss)
1. **Bloodlust / Blutrausch (`tank_bloodlust`):** Der Tank heilt sich bei jedem verursachten Schaden um `12%` (+`6%` pro Stack) des Schadenswertes. Je niedriger seine aktuellen HP, desto schneller und härter schlägt Ability 1 zu (bis zu `+60%` Attack-Speed/Damage).
2. **Thorns Supernova (`tank_thorns`):** Erlittener Schaden wird gespeichert (gedeckelt auf `150%` Max-HP) und alle `2.5s` als blaue Schockwelle rings um den Tank reflektiert.
3. **Gravity Singularity (`tank_gravity_taunt`):** Ability 2 (Magnet-Spott) hat `+40%` größeren Radius, zieht Gegner doppelt so stark zusammen und hinterlässt für `4s` ein brennendes Gravitationsfeld, das Gegner verlangsamt und kontinuierlich schädigt.
4. **Titan Chassis (`tank_colossus`):** `+35%` maximale HP, `+15%` Blob-Größe und stärkere Schilde.
5. **Seismic Cleave (`tank_seismic`):** Ability 1 (Schockwellen-Hieb) sendet zusätzlich eine weitreichende Erdspalte nach vorne, die alle getroffenen Gegner kurz betäubt/verlangsamt (`STUN`/`SLOW`).

---

## Proc-Regeln & Obergrenzen (Stabilität trotz "Overpowered")
- **Keine Proc-Ketten:** Alle von Perks erzeugten Effekte (Splash, Kettenblitz, Overheal-Laser, Tether-Anteil, Dornen-Nova, Lifesteal, HoT-Ticks) laufen über `combat.ts` mit `isProc: true`. Bei `MAX_PROC_DEPTH = 1` lösen Procs **keine weiteren** Perk-Hooks aus (z. B. kein Kettenblitz aus Splash-Schaden, keine Tether-Teilung von Tether-Heilung).
- **HoT-Zonen:** max. `3` aktive Zonen pro Heiler; eine neue Zone innerhalb von `80` Einheiten einer bestehenden frischt diese auf, statt eine neue anzulegen.
- **Projektile:** max. `60` aktive Projektile pro Spieler; bei Überschreitung wird das älteste entfernt.
- **Gravitationsfelder/Minen:** max. `2` gleichzeitig pro Spieler.
- Alle Obergrenzen in `PERK_CONFIG`, im Tick-Log überwacht.

---

## Zu erstellende / anzupassende Module

### 1. Deklarative Perk-Registry (`src/shared/perks.ts` & `src/shared/types.ts`)
- `PerkDefinition`: `{ id: string, role: Role | 'GENERIC', name: string, description: string, maxStacks: number, tags: string[] }`
- Hilfsfunktionen: `getPerksForRole(role)`, `rollPerkChoices(role, currentPerks, rng, count = 3)` (gewichtete Auswahl, deterministisch testbar über injizierten `rng`).
- Erweiterung `PlayerNetState`: `activePerks: Record<string, number>`, `perkHistory: string[]` (für LIFO-Verlust), `pendingDrafts: string[][]` (für den Empfänger nur der vorderste Draft + Anzahl), `tetherTargetId?: string`.
- Client -> Server Nachricht: `{ type: 'choose_perk', perkId: string }` – Server prüft, dass `perkId` im aktuellen Draft liegt.

### 2. Server-Perk-Engine (`src/server/perks/` & `src/server/systems/perkSystem.ts`)
- **Ein Modul pro Perk**, z. B. `src/server/perks/dd/chain.ts`, implementiert das Interface:
  ```ts
  interface PerkHandler {
    id: string;
    modifyStats?(stats: StatBlock, stacks: number, player: Player): void;
    onDamageDealt?(ctx: DamageContext, stacks: number): void;
    onHealApplied?(ctx: HealContext, stacks: number): void;
    onKill?(ctx: KillContext, stacks: number): void;
    update?(world: GameWorld, player: Player, stacks: number, dt: number): void;
  }
  ```
- `src/server/perks/index.ts` sammelt alle Handler in einer Map (`id → PerkHandler`).
- **`perkSystem.ts`** (reiner Dispatcher, keine Perk-spezifische Logik):
  - Registriert sich einmal als Hook in `combat.ts` und ruft für den Verursacher nur die Handler seiner aktiven Perks auf.
  - `getPlayerStats(player)`: kombiniert Basis-Stats, `modifyStats` aller Perks und `effectSystem`-Modifikatoren; **gecacht**, neu berechnet nur bei Perk-/Effekt-Änderung.
  - `updatePassivePerks(world, dt)`: ruft `update` auf (HoT-Zonen, Gravitationsfelder, Tether, Dornen-Novas).
  - Draft-Verwaltung: `grantLevelUp`, `choosePerk`, `removePerksAboveLevel`.
- **Bots** (Phase 2b) wählen über `choosePerk` mit gewichteter Rollen-Präferenz nach kurzer Verzögerung.

### 3. Modulares Draft-UI & Spezialeffekte (`src/client/ui/perkDraftUi.ts` & `src/client/render/fxRenderer.ts`)
- **`src/client/ui/perkDraftUi.ts`**: Eigenständiges UI-Modul für das 3-Karten-Overlay (`[1]`, `[2]`, `[3]`, Zähler für weitere Drafts) und die Leiste aktiver Perk-Badges.
- **`src/client/render/fxRenderer.ts`**: Rendert HoT-Heilringe, Kettenblitze, Gravitations-Wirbel, Blutrausch-Aura und den grünen Guardian-Tether-Strahl.

---

## Akzeptanzkriterien & Verifikation (Definition of Done)
1. `npm run build` und `npm test` laufen fehlerfrei durch.
2. Alle Perks sind zentral in `src/shared/perks.ts` definiert, ihre Logik liegt in je einem Modul unter `src/server/perks/`; `perkSystem.ts` enthält keine Perk-IDs.
3. Beim Level-Up erscheinen 3 Karten (rollenspezifisch + generisch), die ohne Spielunterbrechung per Taste `1`, `2`, `3` gewählt werden können; mehrere Level-Ups werden nacheinander angeboten.
4. **Unit-Tests:** `rollPerkChoices` (keine ausgereizten Perks, Gewichtung), jeder Perk-Handler einzeln, **Proc-Begrenzung** (Splash löst keinen Kettenblitz aus; Tether-Heilung wird nicht erneut geteilt), HoT-Zonen-Obergrenze/Zusammenführen.
5. **Stresstest (headless):** `DD` mit maximalem Multishot + Chain + Splash und `HEAL` mit HoT + Tether + Overheal kämpfen `60s` gegen `40` Gegner; der Tick bleibt im Schnitt unter `10ms`, keine Endlosschleife, Entitätszahl bleibt unter den Obergrenzen.
6. HoT-Zonen (`HEAL`), AoE-Splash/Multishot (`DD`) und Blutrausch-Selbstheilung (`TANK`) funktionieren im Kampf und sind visuell klar im Canvas erkennbar.
