# Phase 5: Modulares Account-, Shop-, Dual-Currency- & Battle-Pass-System (Gast + Login)

## Kontext & Ziel der Phase
In **Phase 5** bauen wir die Meta-Progression und Monetarisierungs-Grundlage **strikt modular, sicher und zukunftssicher** ein:
1. **100% kostenlos & sofort ohne Account spielbar (Guest-First):**
   - Spieler können ohne Account direkt starten. Beim ersten Beitritt stellt der Server ein zufälliges **Gast-Token** aus (`32 Byte`, im `localStorage` gespeichert). Verdiente `bossTokens` und `seasonXp` werden **serverseitig** unter diesem Token gespeichert (`guestProgress`, Ablauf nach `7` Tagen Inaktivität) und können bei einer nachträglichen Registrierung mit 1 Klick auf den Account übernommen werden (`claimGuestProgress`).
   - **Der Client meldet niemals Beträge** – er schickt nur sein Gast-Token, die Werte kommen ausschließlich aus dem Speicher des Servers. Ein Gast-Token kann nur einmal übernommen werden.
2. **Saubere Service-Architektur (`src/server/services/`):**
   - Statt Datenbank-Zugriffe mit dem Game-Server zu vermischen, nutzen wir ein **Repository-Interface (`IStorageRepository`)**. Standard-Implementierung ist `SqliteStorageRepository` (`better-sqlite3`, Datei `data/game.db`, WAL-Modus), die später ohne Änderung an der Spiellogik gegen PostgreSQL/Supabase ausgetauscht werden kann. Für Tests gibt es `InMemoryStorageRepository`.
   - Grund gegen eine JSON-Datei: Gleichzeitige Schreibzugriffe (Boss-Belohnungen für viele Spieler + Käufe) können sie korrumpieren; SQLite bietet atomare Transaktionen.
3. **Dual-Currency System (Gratis + Premium vorbereitet):**
   - **`bossTokens` (Gratis-Währung):** Verdient man im Spiel pro besiegtem World-Boss.
   - **`premiumGems` (Premium-Währung):** Im Datenmodell, UI und Shop bereits vollständig integriert (inkl. vorbereitetem `paymentWebhookStub` / Test-Auflade-Endpunkt, um später Stripe/PayPal/LemonSqueezy nahtlos einzuhängen).
4. **Modularer Battle Pass (`seasonXp`, Free-Track & Premium-Track):**
   - Jeder World-Boss-Kill und Run bringt **`seasonXp`**.
   - Ein deklarativer Battle-Pass-Katalog (`BATTLE_PASS_TIERS` in `src/shared/cosmetics.ts`) definiert Stufenbelohnungen auf einer **Free-Spur** und einer **Premium-Spur** (freischaltbar mit `premiumGems`).
   - **Saisons:** `SEASON_CONFIG { id, startsAt, endsAt }`; `seasonXp`, `hasPremiumPass` und `claimedPassTiers` werden **pro Saison** gespeichert und mit einer neuen Saison zurückgesetzt. Gekaufte Cosmetics bleiben dauerhaft.
5. **Cosmetic- & Boost-Shop (Skins, Trails & faire Session-Boosts):**
   - Skins und Trails verändern den Kern und Schweif des Blobs, während der äußere Neon-Rahmen immer klar die Rolle (`DD` Rot, `HEAL` Grün, `TANK` Blau) anzeigt.
   - **No-Pay-to-Win-Regel:** Gameplay-wirksame Items (Boosts) sind **nur für `bossTokens`** erhältlich – nie für `premiumGems` und nie in der Premium-Spur des Battle Pass. `premiumGems` kaufen ausschließlich Kosmetik und den Premium-Pass.

---

## Deklarativer Katalog (`src/shared/cosmetics.ts`)

### 1. Währungen & Preise
Jedes Shop-Item definiert `costCurrency: 'BOSS_TOKENS' | 'PREMIUM_GEMS'` und `costAmount: number`. Items mit zwei Preisen werden als zwei Angebote mit derselben `itemId` geführt. Eine Prüfung beim Start stellt sicher, dass kein Item der Kategorie `BOOST` einen `PREMIUM_GEMS`-Preis hat.

### 2. Cosmetics (Skins & Trails)
- **Blob-Core Skins (`category: 'SKIN'`):**
  - `default`: Klassischer dunkler Neon-Kern (`0 Tokens`)
  - `plasma_vortex`: Rotierender Plasma-Wirbel im Inneren (`25 Boss-Tokens`)
  - `cyber_hex`: Geometrisches Hexagon-Kraftfeld (`40 Boss-Tokens`)
  - `void_star`: Pulsierender Schwarzes-Loch-Kern (`75 Boss-Tokens`)
  - `celestial_prime`: Exklusiver Astral-Kern (`300 Premium-Gems` oder Battle-Pass Tier)
- **Bewegungs-Spuren (`category: 'TRAIL'`):**
  - `none`: Standard (`0 Tokens`)
  - `ember_sparks`: Leuchtende Funken-Partikel (`30 Boss-Tokens`)
  - `neon_ribbon`: Flüssiger Lichtschweif in Klassenfarbe (`50 Boss-Tokens`)
  - `cosmic_dust`: Galaktische Glitzer-Spur (`200 Premium-Gems` oder `90 Boss-Tokens`)
- **Run-Boosts (`category: 'BOOST'`, nur `bossTokens`):**
  - `boost_xp_magnet`: `+35%` XP-Sammelradius & `+15%` Bonus-XP für den nächsten Run (`10 Boss-Tokens`)
  - `boost_starter_perk`: Startet die Runde direkt mit 1 zufälligen Klassen-Gimmick auf Level 1 (`15 Boss-Tokens`)
  - Boosts liegen in `activeBoosts` und werden beim **nächsten Run-Start** verbraucht (max. 1 Boost pro Typ und Run).

### 3. Battle Pass (`BATTLE_PASS_TIERS`)
- Deklarative Stufen (z. B. Stufen 1 bis 10 für das MVP, beliebig erweiterbar auf 50+):
  - Jede Stufe (`tier`, `requiredXp` – **kumulativ** ab Saisonbeginn) hat ein `freeReward` (z. B. `bossTokens`, Boosts, Basis-Skin) und ein `premiumReward` (ausschließlich exklusive Skins/Trails oder `premiumGems`).

---

## Sicherheit & Auth-Details
- **Passwort-Hashing:** asynchrones `crypto.scrypt` (**nicht** `scryptSync` – das würde den Event-Loop und damit den 25-Hz-Tick blockieren), zufälliger Salt pro Nutzer, Vergleich mit `crypto.timingSafeEqual`.
- **Sessions:** zufälliges Session-Token (`32 Byte`); in der DB wird nur sein SHA-256-Hash gespeichert, Ablauf nach `30` Tagen. Übertragung als `HttpOnly`, `SameSite=Strict`, `Secure`-Cookie (in Produktion).
- **WebSocket-Auth:** Beim Upgrade auf `/ws` liest der Server das Session-Cookie (gleiche Origin) und verknüpft die Verbindung mit dem Account; ohne Cookie ist man Gast (Gast-Token über `join`).
- **Rate-Limiting:** Login/Registrierung max. `5` Versuche/Minute pro IP, Shop-/Claim-Endpunkte max. `30`/Minute pro Nutzer.
- **Eingaben:** Benutzername `3–16` Zeichen `[a-zA-Z0-9_]`, eindeutig ohne Rücksicht auf Groß-/Kleinschreibung; Passwort min. `8` Zeichen.
- **Transaktionen:** Kauf, Claim und Belohnungsgutschrift laufen jeweils in einer DB-Transaktion (Guthaben prüfen + abziehen + Item gutschreiben atomar) → kein Doppelkauf, kein negatives Guthaben.
- **Payment-Stub:** Der Test-Auflade-Endpunkt ist nur aktiv, wenn `NODE_ENV !== 'production'` **und** `ENABLE_DEV_PAYMENTS=1` gesetzt ist. Der spätere echte Webhook muss die Signatur des Anbieters prüfen und idempotent sein (Event-ID speichern).

---

## Zu erstellende / anzupassende Module

### 1. Austauschbare Server-Services (`src/server/services/`)
- **`src/server/services/storageRepository.ts`**:
  - Definiert `AccountProfile` (`id`, `username`, `passwordHash`, `bossTokens`, `premiumGems`, `totalBossKills`, `ownedCosmetics`, `equippedSkin`, `equippedTrail`, `activeBoosts`) und `SeasonProgress` (`userId`, `seasonId`, `seasonXp`, `hasPremiumPass`, `claimedPassTiers`), `GuestProgress` (`guestTokenHash`, `bossTokens`, `seasonXp`, `lastSeenAt`, `claimedByUserId?`), `Session` (`tokenHash`, `userId`, `expiresAt`).
  - Exportiert `IStorageRepository` (inkl. `transaction(fn)`) + `SqliteStorageRepository` (Standard, mit Schema-Migrationen) + `InMemoryStorageRepository` (Tests).
- **`src/server/services/authService.ts`**:
  - Registrierung, Login, Logout, Passwort-Hashing (async `crypto.scrypt`), Session-Prüfung und `claimGuestProgress(userId, guestToken)`.
- **`src/server/services/rewardService.ts`**:
  - Implementiert den `onRewardPlayersBatchCallback` aus Phase 4: schreibt Boss-Tokens/Season-XP und `totalBossKills` für alle qualifizierten menschlichen Spieler (Accounts + Gäste) eines Boss-Kills gebündelt in **einer einzigen** SQLite-Sammel-Transaktion (`storageRepository.transaction(...)`), damit der 25-Hz-Server-Tick niemals durch mehrfache Disk-Syncs ausgebremst wird.
- **`src/server/services/shopService.ts`**:
  - `buyItem(userId, offerId)` (prüft `bossTokens` bzw. `premiumGems` transaktional), `equipCosmetic(userId, itemId)`.
- **`src/server/services/battlePassService.ts`**:
  - `addSeasonXp(userId, xp)`, `upgradeToPremiumPass(userId)`, `claimTierReward(userId, tier, track)` (prüft erreichte Stufe, Premium-Status und Doppel-Claim).
- **`src/server/api/`**: dünne HTTP-Routen unter `/api/*` (Auth, Shop, Battle Pass, Profil), die nur Services aufrufen.

### 2. Modulare Client-UI-Komponenten (`src/client/ui/`)
Damit der Start-Screen übersichtlich und erweiterbar bleibt, wird jedes Panel als eigenes kleines Modul angelegt:
- **`src/client/ui/authUi.ts`**: Login-/Registrierungs-Modal (mit Hinweis „Gast-Fortschritt übernehmen“) + Anzeige von `🪙 Boss-Tokens` und `💎 Premium-Gems` in der Top-Bar.
- **`src/client/ui/shopUi.ts`**: Modularer Tab für Skins, Trails und Run-Boosts (Filter nach Kategorie, Kauf mit Boss-Tokens oder Gems, Ausrüsten).
- **`src/client/ui/battlePassUi.ts`**: Visuelle Battle-Pass-Leiste (aktuelle Stufe, Fortschrittsbalken `seasonXp`, Saison-Restzeit, Free- vs. Premium-Belohnungen und `Claim`-Buttons).

### 3. Renderer-Erweiterung (`src/client/render/entityRenderer.ts` & `fxRenderer.ts`)
- Zeichnet die ausgerüsteten Core-Skins im Inneren des Blobs und spawnt Trail-Partikel bei Bewegung, während der äußere Rollen-Rahmen (`DD` Rot, `HEAL` Grün, `TANK` Blau) immer klar sichtbar bleibt.

---

## Rechtliche Checkliste (vor Aktivierung echter Zahlungen)
- Impressum, Datenschutzerklärung (DSGVO: welche Daten, Speicherdauer, Account-Löschung auf Anfrage), AGB.
- Widerrufsrecht bei digitalen Inhalten: ausdrückliche Zustimmung + Bestätigung des Erlöschens vor dem Kauf (§ 356 Abs. 5 BGB).
- Preisangaben in Euro inkl. MwSt. neben Gem-Preisen; Jugendschutz/Altersangabe prüfen.

---

## Akzeptanzkriterien & Verifikation (Definition of Done)
1. `npm run build` und `npm test` laufen fehlerfrei durch.
2. Persistenz, Auth, Rewards, Shop und Battle Pass sind sauber als unabhängige Services unter `src/server/services/` und UI-Module unter `src/client/ui/` getrennt; kein Service greift direkt auf `GameWorld` zu.
3. Spielen ohne Account funktioniert sofort; nach einem Boss-Kill können Gast-Belohnungen bei Registrierung übernommen werden – **nur über das Gast-Token**, genau einmal.
4. **Unit-Tests (mit `InMemoryStorageRepository`):** Registrierung/Login/Session-Ablauf, Gast-Claim (doppelter Claim schlägt fehl, Client-Beträge werden ignoriert), Kauf bei zu wenig Guthaben schlägt fehl, keine `BOOST`-Items mit Gem-Preis, Battle-Pass-Claim nur bei erreichter Stufe und passender Spur, Saison-Reset.
5. **Integrationstest:** Gleichzeitige Käufe desselben Nutzers führen nie zu negativem Guthaben.
6. Der Test-Auflade-Endpunkt ist mit `NODE_ENV=production` nicht erreichbar.
7. Sowohl `bossTokens` als auch `premiumGems`, der Kauf/Ausrüsten von Skins/Trails/Boosts sowie das Aufsteigen und Einlösen von **Battle-Pass-Stufen** funktionieren Ende-zu-Ende.
