# Refactor Phase 1: Persistenz, Transaktionssicherheit & DB-Konsolidierung (P0)

> **Einsatz als Chat-Prompt:** Kopiere diese Datei komplett in einen neuen Chat. Alle Dateipfade, Probleme, Ziel-Interfaces und Verifikationsschritte sind enthalten.

## Kontext & Ziel der Phase

Vor der Anbindung von **Stripe-Checkout** (`POST /api/payments/checkout`, `POST /api/payments/webhook`), **Account-Talent-Tree** und **Account-Rollen-XP** muss die Persistenzschicht von Trinity Arena **echte Daten- und Transaktionssicherheit** garantieren.

Aktuell gibt es vier kritische Risiken in `src/server/services/storage/` und `src/server/services/betterAuth.ts`:
1. **Stiller, dauerhafter Datenverlust:** `WriteBehindQueue.executeWithRetry()` (`src/server/services/storage/writeBehindQueue.ts:181-203`) gibt nach 3 schnellen Retries (`15ms + 30ms + 60ms ≈ 105ms`) auf, loggt nur `console.error` und **verwirft den Write dauerhaft**. RAM-Cache und DB laufen unwiderruflich auseinander. Außerdem fehlt ein `SIGINT`/`SIGTERM`-Shutdown-Hook in `src/server/index.ts:513-520`, und mutierende HTTP-Endpunkte (`src/server/api/index.ts:376-478`) rufen kein `flush()` auf.
2. **Keine atomaren Multi-Table-Transaktionen in der DB:** `CachedWriteBehindRepository.transaction()` (`src/server/services/storage/cachedRepository.ts:69-87`) macht nur den In-Memory-Cache atomar und stellt danach getrennte Einzel-Ops in die `WriteBehindQueue`. Bei einem Crash oder Fehler zwischen zwei Ops entstehen korrupte Zustände (z. B. `accounts.premium_gems` gutgeschrieben, `payment_events` nicht gespeichert → Doppelgutschrift bei Stripe-Retry; oder `accounts` gutgeschrieben, `guest_progress.claimed_by_user_id` nicht gesetzt → doppelter Guest-Claim).
3. **Event-Loop-Freeze durch Full-DB-Deep-Clone:** `InMemoryStorageRepository.transaction()` (`src/server/services/storage/inMemoryRepository.ts:65-97`) führt bei **jeder** Transaktion (Shop-Kauf, Player-Join, Boss-Kill mitten im 25-Hz-Loop!) ein synchrones `JSON.parse(JSON.stringify(...))` über **alle 4 kompletten Maps** aus. Zusätzlich lädt `CachedWriteBehindRepository.hydrate()` beim Start die gesamte DB in den RAM, wobei `SupabasePort` (`supabasePort.ts:66-85`) durch PostgREST standardmäßig still bei **1.000 Rows** abschneidet.
4. **4 konkurrierende DB-Treiber & Schema-Drift:** `package.json` schleppt `postgres`, `pg`, `@supabase/supabase-js` und `node:sqlite` gleichzeitig mit.
   - `PostgresPort` (`postgres.js`) und `BetterAuth` (`pg.Pool`) öffnen zwei getrennte Postgres-Pools mit inkonsistentem SSL (`rejectUnauthorized: false` in `src/server/services/betterAuth.ts:154`).
   - `tryResolvePostgresFromEnv()` (`src/server/services/storage/factory.ts:50`) ignoriert `DIRECT_URL`, sodass DDL & Better-Auth-Migrationen über den Transaction-Pooler (Port `6543`) statt Session-Port `5432` laufen.
   - `SupabasePort.getAuthDatabaseTarget()` (`supabasePort.ts:60-62`) liefert `{ kind: 'postgres' }` — ist keine `DATABASE_URL` gesetzt, fällt `betterAuth.ts:143-176` **kommentarlos auf `memoryAdapter`** zurück.
   - `betterAuth.ts:344-357` führt bei jedem Postgres-Start Supabase-spezifisches `REVOKE ... FROM anon, authenticated` aus (crasht auf Standard-Postgres).
   - `sqlitePort.ts` vs. `postgresPort.ts` vs. `supabase/migrations/` haben divergente Defaults, `CHECK`-Constraints, Foreign Keys und Indizes.

---

## Architektur-Zielbild

1. **Zwei klar getrennte Persistenz-Pfade statt „alles durch Write-Behind“:**
   - **Kritische Account-/Geld-/Inventar-Mutationen** (`createAccount`, `updateAccount`, Shop-Kauf/Equip, BattlePass-Upgrade/Claim, Guest-Claim, Payment-Webhooks, Boost-Verbrauch beim Join): laufen über **echte asynchrone DB-Transaktionen** direkt auf dem aktiven Treiber (Postgres bzw. SQLite lokal / InMemory im Test) und antworten dem Client erst, wenn die DB-Transaktion committed hat.
   - **High-Frequency Boss-Kill-Rewards** (`grantBossKillRewardsBatch`): dürfen weiterhin asynchron außerhalb des 25-Hz-Ticks gebatcht werden, **aber** mit:
     - expliziter Idempotenz (z. B. `batchId` oder Deduplizierungs-Logik, sodass Retries keine doppelten Deltas anwenden),
     - belastbarem Backoff/Retry und sichtbarem Fehler-Handling (kein stilles Wegwerfen nach 105 ms).
2. **Ein einziger Postgres-Pfad (kein `@supabase/supabase-js`-Port mehr):**
   - `STORAGE_DRIVER`: `postgres` (Produktion / Supabase-Postgres), `sqlite` (lokales Dev), `memory` (Tests).
   - `SupabasePort` (`src/server/services/storage/supabasePort.ts`) entfernen und `@supabase/supabase-js` aus `package.json` entfernen (falls nirgendwo sonst genutzt — vorher per grep prüfen!).
   - Prüfen, ob `PostgresPort` ebenfalls `pg.Pool` nutzt, sodass App + Better Auth **einen gemeinsamen Pool** teilen und `postgres` (`postgres.js`) komplett entfallen kann — oder sauber dokumentieren, warum beide bleiben. Ziel ist klar **ein** Postgres-Client (`pg`), wenn ohne Nachteile machbar.
3. **Saubere Migrations- und Pooler-Trennung:**
   - Laufzeit-Queries nutzen `DATABASE_URL` (Pooler-kompatibel).
   - DDL / Better-Auth-Migrationen nutzen `DIRECT_URL ?? DATABASE_URL`.
   - Kein Supabase-spezifisches `REVOKE ... FROM anon, authenticated` mehr im Runtime-Code (`betterAuth.ts:344-357`) — das liegt bereits in `supabase/migrations/20261115000000_better_auth.sql`.
   - TLS-Verifikation in `betterAuth.ts:154` korrigieren (kein blindes `rejectUnauthorized: false`; konfigurierbar über Env/CA-Option statt pauschal unsicher).
4. **Schnelles `InMemoryStorageRepository` ohne Full-DB-Deep-Clone:**
   - `transaction()` in `inMemoryRepository.ts` nutzt einen leichtgewichtigen Rollback-Mechanismus (nur berührte Keys sichern) statt alle 4 Maps tief zu klonen.
   - `getAccountByUsername()` über einen `usernameLower -> userId`-Index in `O(1)` statt `O(N)`-Scan.
5. **Lifecycle-Hygiene:**
   - `SIGINT` und `SIGTERM` in `src/server/index.ts` rufen sauber `app.close()` (inkl. `storageRepo.close()` / Flush laufender Reward-Batches) auf.
   - Periodischer Cleanup für abgelaufene Gäste (`deleteExpiredGuests`), damit `guest_progress` nicht unbegrenzt wächst.

---

## Betroffene Dateien

- **Stark umbauen / ersetzen:**
  - `src/server/services/storage/types.ts` (asynchrones `IStorageRepository` + echte `runInTransaction(tx => ...)`)
  - `src/server/services/storage/inMemoryRepository.ts` (O(1) Username-Index, leichtgewichtiges Transaktions-Rollback)
  - `src/server/services/storage/postgresPort.ts` (echte transaktionale Queries via `pg.Pool` oder `postgres`, `DIRECT_URL` für `init()`)
  - `src/server/services/storage/sqlitePort.ts` (Schema an Postgres/Migrationen angleichen: `CHECK`-Constraints, FKs, Default `'["default","none"]'`, Indizes; redundante Doppel-Klasse `SqliteStorageRepository` vereinheitlichen)
  - `src/server/services/storage/cachedRepository.ts` & `writeBehindQueue.ts` (entfernen für kritische Writes; falls für Boss-Rewards beibehalten, schmaler `RewardBatchWriter` mit Idempotenz & sauberem Retry)
  - `src/server/services/storage/factory.ts` & `src/server/services/storageRepository.ts`
  - `src/server/services/betterAuth.ts` (Pool-Sharing / `DIRECT_URL` / TLS / kein Runtime-`REVOKE` / kein stiller `memoryAdapter`-Fallback in Prod)
- **Anpassen auf async Repository-Calls:**
  - `src/server/services/authService.ts`
  - `src/server/services/shopService.ts`
  - `src/server/services/battlePassService.ts`
  - `src/server/services/guestProgressService.ts`
  - `src/server/services/rewardService.ts`
  - `src/server/api/index.ts` (Handler auf `await` umstellen)
  - `src/server/index.ts` (`SIGINT`/`SIGTERM`-Shutdown, async Cosmetics/Boost-Auflösung bei WS-Join)
  - `src/server/playerLifecycle.ts` & `src/server/gameWorld.ts` (falls `consumePlayerRunBoosts` / `resolvePlayerCosmetics` beim Run-Reset synchron aufgerufen werden — sauber auf cached Player-Run-State oder async Hook umstellen, **ohne** den 25-Hz-Tick zu blockieren!)
- **Entfernen:**
  - `src/server/services/storage/supabasePort.ts` (und `@supabase/supabase-js` aus `package.json`, falls sonst ungenutzt)
- **Tests aktualisieren / ergänzen:**
  - `tests/storage.test.ts`, `tests/phase5.test.ts`, `tests/phase6Server.test.ts`

---

## Konkrete Umsetzungsschritte

1. **Bestandsaufnahme aller Aufrufer von `IStorageRepository`:**
   - Alle synchronen Aufrufe im Game-Tick finden (insbesondere `playerLifecycle.ts`, `gameWorld.ts`, `roomManager.ts`, `rewardService.ts`).
   - Wichtig: Der **25-Hz-Simulations-Tick darf niemals auf DB-I/O `await`en**!
     - Beim WS-Join (`resolveJoinIdentity`) werden Cosmetics & aktive Boosts bereits `async` geladen.
     - Beim Run-Reset (`VICTORY_COLLAPSE` → neue Runde) dürfen keine synchronen DB-Reads/Writes im Tick stattfinden: entweder cached `ServerPlayer` seine Cosmetics/Pending-Boosts (aktualisiert via `RoomManager.updatePlayerCosmetics`), oder der Reset triggert einen asynchronen Refresh außerhalb von `step()`.
2. **Repository-Interface bereinigen (`types.ts`):**
   - Alle I/O-Methoden als `Promise<...>` definieren.
   - `transaction<T>(fn: (tx: IStorageTransaction) => Promise<T>): Promise<T>` einführen, sodass `ShopService`, `BattlePassService`, `GuestProgressService` und `Payment`-Verarbeitung echte atomare DB-Transaktionen ausführen (`BEGIN` … `COMMIT`/`ROLLBACK` mit `SELECT ... FOR UPDATE` in Postgres bzw. `BEGIN IMMEDIATE` in SQLite).
3. **Treiber konsolidieren:**
   - Prüfen, ob `@supabase/supabase-js` irgendwo außerhalb von `supabasePort.ts` genutzt wird; wenn nein, entfernen.
   - `PostgresStorageRepository` (mit `pg.Pool`, geteilt mit `BetterAuth`, oder klar getrennte Config mit `DIRECT_URL` für Migrationen) implementieren.
   - `SqliteStorageRepository` implementieren mit Schema-Parität zu `supabase/migrations/` (`CHECK`-Constraints, `FOREIGN KEY`s, `owned_cosmetics` Default `'["default","none"]'`, Indizes, `PRAGMA foreign_keys = ON`).
   - `InMemoryStorageRepository` auf `O(1)` Username-Lookup + leichtgewichtigen Rollback (ohne `cloneDeep` aller Maps) umstellen.
   - Sicherstellen, dass `resolveStorageConfig` in `NODE_ENV=production` **niemals** still auf `memory` zurückfällt, sondern beim Start klar fehlschlägt, wenn die DB-Config fehlt.
4. **Services & API migrieren:**
   - `ShopService`, `BattlePassService`, `GuestProgressService`, `AuthService` auf `await this.repo.transaction(async (tx) => ...)` umstellen.
   - `RewardService` über einen dedizierten, idempotenten asynchronen Batch-Writer anbinden (mit konfigurierbarem Retry, Error-Callback und `flush()` beim Shutdown).
   - Periodischen Guest-Cleanup (`deleteExpiredGuests`) sauber im Server-Lifecycle registrieren (und in `app.close()` `clearInterval` aufrufen!).
5. **Graceful Shutdown in `src/server/index.ts`:**
   - Im `isMain`-Block `SIGINT` und `SIGTERM` abfangen, `app.close()` (mit Timeout-Fallback) aufrufen und danach sauber beenden.
6. **Better Auth bereinigen (`betterAuth.ts`):**
   - `DIRECT_URL` für `getMigrations().runMigrations()` verwenden (oder Migrationen via `supabase/migrations/` steuern und Runtime-DDL in Produktion optional abschaltbar machen).
   - Runtime-`REVOKE ... FROM anon, authenticated` entfernen.
   - `rejectUnauthorized: false` beseitigen (Standard-TLS-Verifikation nutzen; optional `DATABASE_SSL_REJECT_UNAUTHORIZED=false` nur als explizites Opt-in für lokale Self-Signed-Setups).

---

## Nicht-Ziele (bleibt für spätere Phasen)

- Keine HTTP-Router-/WS-Gateway-Zerlegung (`server/index.ts`, `api/index.ts`) — das kommt in **Phase 2**.
- Keine neuen Stripe-Endpunkte oder Talent-Tree-Tabellen — diese Phase schafft nur das sichere Fundament dafür.
- Keine Änderungen an Client-Code oder Spiel-Simulation (außer der Entkopplung synchroner DB-Callbacks aus dem 25-Hz-Tick).

---

## Akzeptanzkriterien & Verifikation (Definition of Done)

1. `npm run build` (`tsc --noEmit && vite build`) und `npm test` laufen komplett fehlerfrei durch.
2. **Atomaritätstest:** Schlägt der zweite Schritt innerhalb einer `transaction(...)` fehl (z. B. `recordProcessedPaymentEvent` oder `claimGuestProgress`), wird die komplette DB-Transaktion (inkl. `accounts`-Änderung) in `InMemory`, `Sqlite` und `Postgres` sauber zurückgerollt.
3. **Concurrency-Test:** Parallele `buyItem`-/`claimTierReward`-/`claimGuestProgress`-Aufrufe desselben Users können weder negatives Guthaben noch doppelte Claims erzeugen.
4. **Kein Full-DB-Clone mehr:** `InMemoryStorageRepository.transaction()` klont nicht mehr alle unveränderten Records.
5. **Kein stiller Auth-Fallback:** Fehlende DB-Konfiguration bei `STORAGE_DRIVER=postgres` wirft beim Start einen klaren Fehler statt auf `memoryAdapter` zurückzufallen.
6. **Schema-Parität:** `SqliteStorageRepository` erzwingt dieselben `CHECK`-Constraints und Foreign Keys wie Postgres (`supabase/migrations/`).
7. **Graceful Shutdown:** `SIGINT`/`SIGTERM` rufen `app.close()` auf und flushen offene Reward-Batches sauber.
