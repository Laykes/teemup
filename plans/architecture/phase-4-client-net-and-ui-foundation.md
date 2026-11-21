# Refactor Phase 4: Client-Netzwerk-Fixes, Meta-Store, CSS-Basis & UI-Monolithen (P0/P1)

> **Einsatz als Chat-Prompt:** Kopiere diese Datei komplett in einen neuen Chat. Alle Dateipfade, Zeilennummern, Bugs, Ziel-Interfaces und Verifikationsschritte sind enthalten.

## Kontext & Ziel der Phase

Vor dem Bau neuer UI-Screens aus [notes.md](../../notes.md) (**Stripe-Checkout-Modal inkl. Widerrufs-Checkbox**, **Account-Talent-Tree**, **Rollen-XP-Übersicht** und **erweiterter Skin-Shop**) müssen akute Client-Netzwerk-/UI-Bugs behoben und die UI-Schicht auf eine wartbare Grundlage gestellt werden.

### Verifizierte P0-Client-Bugs aus dem Audit
1. **Stale WebSocket `close`-Race (`src/client/net/socketClient.ts:28-63, 85-91`):**
   - `connect()` ruft bei bestehendem Socket `disconnect()` (`ws.close()`) auf und überschreibt sofort `this.ws`. Das asynchrone `'close'`-Event des *alten* Sockets feuert danach ohne `if (this.ws !== currentWs) return`-Guard und killt `pingLoop` + triggert `onDisconnect` für die **neue** Verbindung.
2. **Leaking `setInterval` & `CONNECTING`-Abbruch beim Join (`src/client/main.ts:264-279`):**
   - `joinGame()` prüft `!this.socket.isConnected()` (was während `CONNECTING` `false` ist) und reißt damit einen gerade aufbauenden Socket ab.
   - Doppelklick auf „ENTER ARENA“ während Disconnected startet zwei `setInterval(..., 50)`-Loops; der erste setzt `pendingJoin = null` und beendet sich, der zweite **leakt für immer** (auch wenn der Server offline ist).
3. **Stilles Verschlucken von Server-Fehlern (`src/client/net/socketClient.ts:41-57`):**
   - Der Server sendet `ErrorMessage` (`JOIN_FAILED`, `RATE_LIMITED`, `ALREADY_JOINED`, `INVALID_MESSAGE`), aber `SocketClient` ignoriert `msg.type === 'error'` komplett — der Spieler hängt kommentarlos in der Lobby fest.
4. **Unbegrenzte `pendingInputs` & unvollständiger Session-Reset (`prediction.ts:102`, `main.ts:111-130, 177-191`):**
   - `ClientPrediction.pendingInputs` hat kein Cap (wächst bei Paketverlust/Rate-Limit unbegrenzt); beim Ablauf von `CDR` während Pending-Input-Replay wird `cooldownMul` nicht aktualisiert (`prediction.ts:213-221`).
   - `onWelcome` & `onDisconnect` rufen weder `inputManager.resetInputs()` noch ein `fxRenderer.reset()` auf (alte Partikel, Beams, Floating Numbers & Dash-Ghosts bleiben beim Reconnect auf dem Bildschirm).
5. **Double-Submit-Races & `innerHTML`-Interpolation (`shopUi.ts`, `battlePassUi.ts`, `lobbyUi.ts`):**
   - `ShopUi` (`shopUi.ts:379-385, 430-438, 478-486`) und `BattlePassUi` (`battlePassUi.ts:252-261, 413-422`) sperren Buttons während laufender POSTs nicht → schnelles Klicken feuert doppelte Käufe/Claims.
   - `lobbyUi.ts:241-267` interpoliert API-Strings (`activeBoosts`), `shopUi.ts:193-196` und `battlePassUi.ts:183-192` interpolieren API-Werte direkt in `innerHTML` statt `textContent`.
6. **60-Hz-DOM-Thrashing:**
   - `BossHudUi.update` (`bossHudUi.ts:407-489`) mutiert ohne Dirty-Check bei jedem Frame (60 Hz) DOM-Styles & Text.
   - `HudUi.update` (`hudUi.ts:1082-1208`) schreibt bei jedem Frame Vitals/Cooldowns, zeichnet die Minimap mit 60 Hz neu (obwohl Daten mit 5 Hz kommen) und zerstört/erstellt die Buff-Bar (`innerHTML = ''` + `createElement`) **10x pro Sekunde**.
   - `PerkDraftUi.update` (`perkDraftUi.ts:206-210`) führt jeden Frame `Object.entries(...).filter(...)` + `JSON.stringify(...)` aus.

### UI-Architektur-Schulden (P1)
- **Umgekehrte Abhängigkeit auf `authUi.ts`:** `main.ts`, `shopUi.ts` und `battlePassUi.ts` importieren `ClientMetaState` und `claimGuestLootFromStorage` aus einer UI-Komponente (`src/client/ui/authUi.ts`), während `ta_guest_token` und `ta_claim_after_oauth` über `main.ts` und `authUi.ts` verstreut sind.
- **Kein Stylesheet, ~5.000 LOC Inline-Styles:** 4x duplizierter Modal-Code (`authUi`, `shopUi`, `battlePassUi`, `lobbyUi`), inkonsistentes Backdrop-Schließen, **kein `Escape`-Handling**, JS-`mouseenter`/`mouseleave`-Listener statt CSS `:hover`, kollidierende `z-index`-Werte (`BossHudUi` und `PerkDraftUi` beide `40`).
- **Zwei echte UI-Monolithen:** `hudUi.ts` (1.676 LOC, 7 Widgets + 703-LOC-Constructor) und `authUi.ts` (1.066 LOC, 5 gemischte Verantwortlichkeiten).

---

## Architektur-Zielbild

1. **Sauberer Client-Netzwerk- & Meta-State-Layer (`src/client/net/`):**
   - `socketClient.ts`: Socket-Identitäts-Guard (`if (this.ws !== ws) return`), `isConnecting()`, `onOpen`- & `onError`-Callbacks, sauberes Join-Queueing ohne `setInterval`.
   - `metaStore.ts` *(neu)*: Single Source of Truth für `ClientMetaState`, `ClientAccountProfile`, `ClientSeasonProgress`, `ClientAuthMeta`, `ta_guest_token` (`localStorage`), `ta_claim_after_oauth` (`sessionStorage`) sowie typsichere API-Methoden (`fetchProfile`, `claimGuestLoot`, `buyShopItem`, `equipCosmetic`, `upgradeBattlePass`, `claimBattlePassTier`, `devTopup`) mit zentralem Fehlerhandling und In-Flight-Request-Schutz.
2. **Zentrales Stylesheet & UI-Primitives (`src/client/styles/` & `src/client/ui/components/`):**
   - `src/client/styles/ui.css` (eingebunden über `main.ts` / Vite): Design-Tokens (CSS-Variablen für Farben, Radien, Fonts), **explizite `z-index`-Skala** (`--z-hud: 20`, `--z-boss-hud: 30`, `--z-perk-draft: 45`, `--z-lobby: 100`, `--z-topbar: 120`, `--z-modal: 200`), echte CSS `:hover`/`:active`/`:disabled`-States.
   - `src/client/ui/components/modal.ts`: Wiederverwendbare `BaseModal`-Komponente (Backdrop, Card, Close-Button, `Escape`-Key-Handler, einheitliches Backdrop-Close, Focus/Open-State) + `StatusBanner`-Helfer.
3. **Zerlegte, Dirty-Checked UI-Komponenten:**
   - `authUi.ts` (1.066 LOC) aufteilen in `src/client/ui/topNavBar.ts` + `src/client/ui/authModal.ts` (beide nutzen `metaStore` & `BaseModal`).
   - `hudUi.ts` (1.676 LOC) zerlegen in `src/client/ui/hud/`:
     - `hudUi.ts` (dünner Koordinator, bewahrt bestehende öffentliche API & exportierte Pure-Helper für `tests/hudUi.test.ts`)
     - `minimapWidget.ts` (Canvas 2D Minimap, nur bei neuem Minimap-Paket oder max. ~10 Hz neu zeichnen)
     - `flowHudWidget.ts`
     - `leaderboardWidget.ts`
     - `microEventHudWidget.ts`
     - `vitalsHudWidget.ts` (HP/Shield/XP/Cooldowns/Respawn mit Dirty-Checking)
     - `playerEffectsBar.ts` (patcht bestehende Badge-Nodes in-place statt `innerHTML = ''` 10x/s)
   - `bossHudUi.ts` & `perkDraftUi.ts`: Dirty-Checking ergänzen (kein unnötiges DOM-Update / `JSON.stringify` bei unverändertem State); Z-Index-Kollision beheben.

---

## Betroffene Dateien

- **Netzwerk & State:**
  - `src/client/net/socketClient.ts`
  - `src/client/net/prediction.ts`
  - `src/client/net/metaStore.ts` *(neu)*
  - `src/client/main.ts`
  - `src/client/render/fxRenderer.ts` & `src/client/render/renderer.ts` (`reset()`-Methode ergänzen)
- **Styles & Basis-Komponenten:**
  - `src/client/styles/ui.css` *(neu)*
  - `src/client/ui/components/modal.ts` *(neu)*
- **UI-Module:**
  - `src/client/ui/authUi.ts` → ersetzen durch `topNavBar.ts` + `authModal.ts`
  - `src/client/ui/hudUi.ts` → aufteilen nach `src/client/ui/hud/*`
  - `src/client/ui/shopUi.ts` (nutzt `metaStore` + `BaseModal`, Double-Submit-Lock, kein `innerHTML` für API-Daten)
  - `src/client/ui/battlePassUi.ts` (nutzt `metaStore` + `BaseModal`, Double-Submit-Lock, kein `innerHTML` für API-Daten)
  - `src/client/ui/lobbyUi.ts` (kein `innerHTML` für `activeBoosts`/Skin/Trail-Namen, zeigt WS-Join-Fehler an)
  - `src/client/ui/bossHudUi.ts` (Dirty-Check, CSS-Klassen, sauberer `z-index`)
  - `src/client/ui/perkDraftUi.ts` (Dirty-Check ohne 60-Hz-`JSON.stringify`, sauberer `z-index`)
- **Tests:**
  - `tests/hudUi.test.ts`, `tests/prediction.test.ts`, ggf. neuer Test für `SocketClient` / `MetaStore`

---

## Konkrete Umsetzungsschritte

1. **Client-Net- & Prediction-P0-Fixes:**
   - `SocketClient`: `const ws = new WebSocket(url); this.ws = ws;` und in jedem Event-Handler (`open`, `message`, `close`, `error`) `if (this.ws !== ws) return;` prüfen. `isConnecting()`, `onOpen` und `onError(msg: ErrorMessage)` ergänzen.
   - `main.ts`: `setInterval` in `joinGame()` komplett entfernen. Ist der Socket `OPEN`, direkt `sendJoin`; ist er `CONNECTING`, `pendingJoin` speichern und in `onOpen` abfeuern; ist er `CLOSED`, `pendingJoin` speichern + `socket.connect()`. Server-`error`-Messages sichtbar in der Lobby anzeigen (mit sicherem `textContent`).
   - `main.ts`: Gemeinsame `resetGameSession()`-Methode für `onWelcome` und `onDisconnect`, die auch `inputManager.resetInputs()` und `renderer.resetFeedback()` (inkl. neuem `fxRenderer.reset()`) ausführt.
   - `prediction.ts`: `pendingInputs` auf max. 60 Einträge deckeln; bei `CDR`-Ablauf während Replay `cooldownMul` aktualisieren; in `main.ts` Aim-Koordinaten pro Sim-Subtick aktualisieren.
2. **`metaStore.ts` einführen:**
   - Alle Meta-Types (`ClientMetaState` etc.), `localStorage`/`sessionStorage`-Zugriffe und `/api/*`-Requests aus `authUi.ts`, `main.ts`, `shopUi.ts`, `battlePassUi.ts` in `src/client/net/metaStore.ts` konsolidieren.
   - In-Flight-Guards pro Aktion (oder pro Offer/Tier) einbauen, damit Doppelklicks weder doppelte Requests senden noch den State korrumpieren.
3. **CSS-Basis & `BaseModal` schaffen:**
   - `src/client/styles/ui.css` erstellen und in `src/client/main.ts` importieren.
   - `BaseModal` (mit `Escape`-Handler, Backdrop-Close, sauberem Show/Hide) für Auth, Shop und BattlePass nutzen.
   - Sämtliche API-String-Interpolationen in `innerHTML` (`lobbyUi.ts:241-267`, `shopUi.ts:193-196`, `battlePassUi.ts:183-192`) durch `textContent`-DOM-Nodes ersetzen.
4. **`authUi.ts` & `hudUi.ts` zerlegen + Dirty-Checking:**
   - `authUi.ts` in `topNavBar.ts` + `authModal.ts` trennen.
   - `hudUi.ts` in die 6 Widgets unter `src/client/ui/hud/` splitten; dabei:
     - bestehende exportierte Pure-Funktionen (`sortDisplayEffects`, `computePlayerBuffBarPosition`, `formatLeaderboardDamage`, `resolveLeaderboardEntries`) weiter sauber exportieren, damit `tests/hudUi.test.ts` grün bleibt (bzw. Tests auf das neue Interface aktualisieren),
     - Dirty-Checking in Vitals/Flow/Leaderboard/MicroEvent/BossHud/PerkDraft einbauen,
     - `playerEffectsBar` bestehende DOM-Badges nach `effect.type` wiederverwenden statt `innerHTML = ''`,
     - Minimap nur bei verändertem `minimap`-Ref oder max. ~10 Hz neu zeichnen.

---

## Nicht-Ziele (bleibt für spätere Phasen)

- Keine Canvas-Renderer-Performance-Umbauten (`entityRenderer.ts`, `shadowBlur`, Frustum-Culling, HiDPI) und keine WebAudio-Umbauten (`soundEngine.ts`) — das kommt in **Phase 5** (einzige Ausnahme hier: `fxRenderer.reset()` für sauberen Session-Reset).
- Keine neuen Features (kein Stripe-UI, kein Talent-Tree-UI) — nur das Fundament dafür.
- Kein UI-Framework (React/Svelte o. ä.) einführen — sauber bei leichtgewichtigem TypeScript + CSS bleiben.

---

## Akzeptanzkriterien & Verifikation (Definition of Done)

1. `npm run build` (`tsc --noEmit && vite build`) und `npm test` laufen fehlerfrei durch.
2. **Neue / aktualisierte Unit-Tests:**
   - `SocketClient`: Stale `close`-Event eines alten Sockets triggert nicht `onDisconnect` auf der neuen Verbindung; `error`-Messages vom Server rufen `onError` auf.
   - `ClientPrediction`: `pendingInputs` überschreitet das Limit (60) nicht; `CDR`-Ablauf im Replay driftet nicht.
   - `ShopUi`/`BattlePassUi` bzw. `metaStore`: Paralleler Doppelklick auf Buy/Claim löst nur **einen** Request aus.
   - `tests/hudUi.test.ts` bleibt grün und prüft, dass `HudUi`/`PlayerEffectsBar` bei unveränderten Daten keine unnötigen DOM-Rebuilds macht.
3. **Sicherheit & Architektur-Check:**
   - Keine `innerHTML`-Interpolation mehr mit Werten aus `/api/profile` (grep auf `innerHTML` in `src/client/ui/` verifizieren).
   - Keine UI-Datei importiert mehr Types oder Fetch-Helper aus `authUi.ts` (alles läuft über `src/client/net/metaStore.ts`).
   - Alle Modals schließen einheitlich mit `Escape` und Klick auf das Backdrop; keine `z-index`-Kollision mehr zwischen Boss-HUD und Perk-Draft.
