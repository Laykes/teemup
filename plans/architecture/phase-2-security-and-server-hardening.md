# Refactor Phase 2: Security, Exploit-Fixes & HTTP/WS-Server-Zerlegung (P0)

> **Einsatz als Chat-Prompt:** Kopiere diese Datei komplett in einen neuen Chat. Voraussetzung: Phase 1 sollte abgeschlossen sein (oder zumindest berücksichtigt werden, dass Service-Calls ggf. `async` sind).

## Kontext & Ziel der Phase

Bevor echte Nutzer, öffentlicher Traffic oder Stripe-Zahlungen auf den Server treffen, müssen konkrete **Security-Lücken, Exploits und Crash-Vektoren** in `src/server/index.ts`, `src/server/api/index.ts`, `src/server/services/` und `src/server/roomManager.ts` geschlossen werden. Gleichzeitig werden die beiden überladenen Backend-Dateien (`src/server/index.ts`, 520 LOC und `src/server/api/index.ts`, 614 LOC) sauber entflochten.

### Verifizierte Probleme aus dem Audit
1. **Secret in `.env.example:20`:** Enthält einen 44-Zeichen-String (`Os6kHAoZ...`), der den `>= 32`-Check in `betterAuth.ts:104` besteht → Risiko bei unbedachtem Kopieren.
2. **10x Boss-Reward-Farming-Exploit (`src/server/index.ts:381-394`, `rewardService.ts:22-51`):** Ein Account oder Gast kann bis zu `WS_MAX_CONNECTIONS_PER_IP = 10` WebSockets parallel öffnen und im selben Raum joinen; `aggregateRewardDeltas` summiert Rewards pro Socket statt pro `userId`/`guestTokenHash`.
3. **Guest-Token-Leak & Session-Fixation (`src/server/api/index.ts:258-282`):** `GET /api/profile?guestToken=<64hex>` liest den Bearer-Token aus dem Querystring (landet in Logs/History/`Referer`) und setzt daraufhin via `GET` ein `Set-Cookie: ta_guest=...`. Außerdem akzeptiert `GuestProgressService.ensureGuestToken` (`guestProgressService.ts:112-141`) jeden clientseitig erfundenen 64-Hex-String und legt dafür eine DB-Zeile an.
4. **Fehlender CSRF-/Origin-/Content-Type-Schutz auf eigenen POST-Routen (`src/server/api/index.ts:328-479`):** Mutierende Cookie-Endpunkte (`/api/shop/*`, `/api/battlepass/*`, `/api/auth/claim-guest`) prüfen weder `Origin` noch `Content-Type: application/json`.
5. **Unhandled-Crash- & DoS-Risiken:**
   - `http.createServer(async (req, res) => ...)` (`src/server/index.ts:237-253`) hat kein `try/catch` (malformed `Host`/`req.url` → `new URL(...)` wirft → Node-Prozess crasht).
   - `RoomManager.startLoop()` (`src/server/roomManager.ts:158-168`) hat kein `try/catch` um `room.step(TICK_DT)`.
   - `RateLimiter` (`src/server/api/index.ts:16-50`) entfernt abgelaufene IP-/User-Keys nie → unbegrenztes Memory-Leak.
   - `RATE_LIMITED_AUTH_PATHS` (`api/index.ts:197-204`) lässt `/api/auth/reset-password`, `/api/auth/change-password`, `/api/auth/change-email`, `/api/auth/delete-user` und `/api/auth/is-username-available` ungeschützt; `GET /api/profile` hat gar kein Rate-Limit.
   - `readJsonBody` (`api/index.ts:74-98`) prüft Zeichen- statt Byte-Länge, ruft bei >64 KB kein `req.destroy()` auf und validiert nicht, dass `JSON.parse` ein Plain-Object liefert (`null`/Array führt zu 500er).
   - 500-Responses (`api/index.ts:574`) und `JOIN_FAILED` (`src/server/index.ts:408-409`) geben rohe `err.message` an den Client zurück (SQL-/Interna-Leak) und loggen 500er nicht serverseitig.
   - Unbekannte `/api/*`-Pfade oder falsche HTTP-Methoden fallen im Produktions-Build auf `serveStaticAsset` → `200 OK` + `index.html` zurück (`src/server/index.ts:161-166, 243-249`).
   - WebSockets haben keinen Ping/Pong-Heartbeat-Reaper (half-open Sockets blockieren dauerhaft IP-Slots und Raumplätze) und kein Pre-Parse-Message-Rate-Limit.
   - `betterAuth.ts:276` ignoriert `process.env.TRUSTED_PROXIES`/`TRUST_PROXY` für `trustedProxyHeaders`.
   - `sendAuthEmail` (`src/server/services/emailService.ts:70-83`) ruft `fetch` ohne Timeout auf.
   - `/api/battlepass/claim` (`api/index.ts:429`) wandelt ungültige `track`-Werte still in `'FREE'` um statt `400` zurückzugeben.
6. **Vermischte Zuständigkeiten:**
   - `src/server/index.ts` (520 LOC) bündelt Static-Assets, WS-Origin-Policy, Composition Root, HTTP-Server, komplettes WS-Gateway und CLI-Entrypoint; zudem wird `roomManager.startLoop()` vor `listen()`/`init()` gestartet (`L466`).
   - `src/server/api/index.ts` (614 LOC) mischt generische HTTP-Infrastruktur (`RateLimiter`, `getClientIp`, `readJsonBody`) mit Domain-Routen → `server/index.ts` muss Infrastruktur rückwärts aus `api/index.ts` importieren.
   - `guestProgressService.ts` mischt Cookie-Parsing, Persistenz und WS-Join-Orchestrierung (`resolveJoinIdentity`).

---

## Architektur-Zielbild

### Neue, klare Ordnerstruktur im Server-Transportlayer
- `src/server/http/`
  - `rateLimiter.ts` — `RateLimiter` mit automatischem Pruning/Max-Key-Schutz (kein Memory-Leak)
  - `clientIp.ts` — `getClientIp`, `resolveTrustedProxies` (gemeinsam genutzt von HTTP, WS & Better Auth!)
  - `originPolicy.ts` — gemeinsame `isOriginAllowed(req, allowedOrigins)`-Prüfung für WS-Handshakes **und** mutierende HTTP-POST-Routen
  - `bodyParser.ts` — gehärtetes `readJsonBody` (Byte-Limit, `req.destroy()`, `Content-Type: application/json`, Plain-Object-Check)
  - `cookies.ts` — `parseCookies`, `buildGuestCookie`, `clearGuestCookie`, `extractGuestToken` (aus `guestProgressService.ts` herausgelöst)
  - `staticAssets.ts` — asynchrones/abgesichertes Static-Serving nur für `GET`/`HEAD` (mit Stream-Error-Handler & Security-Headern wie `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`)
- `src/server/api/`
  - `router.ts` — schlanker deklarativer Dispatcher (inkl. JSON-404 für unbekannte `/api/*`-Routen, CSRF/Origin-Check auf Mutationen, sicheres 500-Error-Logging ohne `err.message`-Leak)
  - `routes/` — schlanke Domain-Routenmodule (`system.ts`, `profile.ts`, `auth.ts`, `shop.ts`, `battlePass.ts`, `payments.ts`), zusammengeführt in `src/server/api/index.ts`
- `src/server/ws/`
  - `wsGateway.ts` — WebSocket-Server-Setup, Heartbeat-Reaper (Ping/Pong), Pre-Parse-Message-Rate-Limit, Single-Active-Session-Enforcer pro `userId`/`guestTokenHash`, `resolveJoinIdentity`
- `src/server/index.ts`
  - Schlanke **Composition Root** (~100–150 LOC): instanziiert Services, `RoomManager`, `ApiRouter`, `WsGateway`, `http.Server` (mit Top-Level `try/catch`); startet `roomManager.startLoop()` erst in `listen()` **nach** `storageRepo.init()` und `authService.init()`.

---

## Konkrete Umsetzungsschritte

1. **`.env.example` & Better-Auth-Proxy-Config fixen:**
   - In `.env.example:20` den Secret durch `CHANGE_ME_GENERATE_WITH_OPENSSL_RAND_BASE64_32` (oder leer mit Kommentar) ersetzen, sodass er niemals versehentlich als gültiger Prod-Secret durchgeht.
   - `resolveTrustedProxies` aus `src/server/http/clientIp.ts` auch in `src/server/services/betterAuth.ts` nutzen, damit `TRUSTED_PROXIES`/`TRUST_PROXY` aus `.env` greifen.
2. **HTTP-Infrastruktur herauslösen & härten (`src/server/http/`):**
   - `RateLimiter`: abgelaufene Fenster regelmäßig beim Zugriff/Perioden-Sweep entfernen und bei leerem Array den Key aus der `Map` löschen (+ Hard-Cap/Eviction gegen IP-Flood-OOM).
   - `readJsonBody`: `Buffer.byteLength` prüfen, bei >64 KB sofort `req.destroy()` + 413; prüfen dass `Content-Type` `application/json` ist (wenn Body geparst wird) und das geparste JSON ein nicht-`null` Plain-Object ist (sonst `400 INVALID_JSON`).
   - `isOriginAllowed`: sowohl für WS (`verifyClient`) als auch für alle mutierenden `/api/*`-Routen (`POST`/`PUT`/`PATCH`/`DELETE`, außer explizit signierte Webhooks wie später Stripe) verwenden.
3. **API-Security & -Validierung fixen (`src/server/api/`):**
   - `GET /api/profile`: Query-Parameter `?guestToken=` entfernen (nur noch Cookie oder `x-guest-token`-Header akzeptieren) und **kein `Set-Cookie` mehr auf `GET`** ausliefern (Guest-Cookie wird nur beim Server-gestützten Join / POST gesetzt).
   - Unbekannte `/api/*`-Routen geben direkt `404 { error: 'NOT_FOUND', message: 'API route not found.' }` (und `405` bei falscher Methode) zurück — fallen niemals auf `index.html` zurück.
   - 500er im Router: Stacktrace intern via `console.error` loggen, an den Client nur `{ error: 'INTERNAL_ERROR', message: 'Internal server error.' }` senden (keine rohe `err.message`).
   - `RATE_LIMITED_AUTH_PATHS` um `/api/auth/reset-password`, `/api/auth/change-password`, `/api/auth/change-email`, `/api/auth/delete-user`, `/api/auth/is-username-available` erweitern; Rate-Limit auch für `GET /api/profile` hinzufügen.
   - `/api/battlepass/claim`: `track` strikt gegen `'FREE' | 'PREMIUM'` validieren (`400 INVALID_TRACK` bei allem anderen).
   - `sendAuthEmail` (`emailService.ts`): `signal: AbortSignal.timeout(10_000)` an `fetch` übergeben.
4. **WS-Gateway härten & 10x Reward-Exploit schließen (`src/server/ws/wsGateway.ts`, `rewardService.ts`, `guestProgressService.ts`):**
   - **Single Active Session pro Identität:** Tracking-Map `activeSessionByIdentity` (`user:<userId>` bzw. `guest:<guestTokenHash>`). Joint dieselbe Identität erneut, wird entweder die vorherige WS-Session sauber getrennt (`4001 Session replaced`) oder der Join abgelehnt (empfohlen: alte Session sauber trennen, damit Reconnect nach Tab-Refresh reibungslos funktioniert).
   - **Defense-in-Depth in `RewardService.aggregateRewardDeltas`:** Pro `userId` bzw. `guestTokenHash` in einem Boss-Kill-Batch maximal **1x** Belohnung gutschreiben (nicht aufaddieren!).
   - **WS-Heartbeat-Reaper:** Alle ~30 s `ws.ping()`, Clients ohne `pong` bis zum nächsten Intervall `ws.terminate()` → gibt `activeConnectionsByIp` und Raum-Slots frei.
   - **Pre-Parse-Message-Limit:** Roh-Nachrichten pro Socket begrenzen (z. B. max. `80 msg/s`) **vor** `JSON.parse`.
   - **Guest-Token-Erzeugung:** `GuestProgressService` akzeptiert nur vom Server ausgestellte/existierende Guest-Tokens (unbekannte 64-Hex-Strings vom Client erzeugen kein neues DB-Row unter dem Client-Token, sondern lösen eine frische Server-Token-Erzeugung aus).
   - **Mid-Session Guest-Claim:** Wenn ein eingeloggter User seinen Gast-Fortschritt via `/api/auth/claim-guest` übernimmt, optional/sauber sicherstellen, dass verbundene Gast-Sessions informiert oder sauber aufgelöst werden.
5. **Crash-Schutz & Composition Root (`src/server/index.ts`, `roomManager.ts`):**
   - `http.createServer` Handler in `try/catch` wickeln (inkl. sicherem URL-Parsing).
   - `RoomManager.startLoop()`: `room.step(TICK_DT)` pro Raum in `try/catch` mit Fehler-Logging wrappen, damit ein Raumfehler nie den Gesamtserver abschießt.
   - `roomManager.startLoop()` erst in `listen()` nach `await storageRepo.init()` und `await authService.init()` starten.
   - `serveStaticAsset`: nur `GET`/`HEAD`, Stream-`error`-Handler und Basis-Security-Header (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`).

---

## Nicht-Ziele (bleibt für spätere Phasen)

- Keine Gameplay-/Simulations-Bugfixes in `gameWorld.ts`, `effectSystem.ts`, `perkSystem.ts`, `microEventSystem.ts` — das ist **Phase 3**.
- Keine Client-UI- oder Client-Socket-Refactors — das ist **Phase 4** (Ausnahme: falls `?guestToken=` irgendwo im Client genutzt wird, prüfen und entfernen; `main.ts` nutzt bereits den `x-guest-token`-Header).

---

## Akzeptanzkriterien & Verifikation (Definition of Done)

1. `npm run build` und `npm test` laufen komplett fehlerfrei durch (inkl. aller bestehenden Security-Tests in `tests/phase5.test.ts` und `tests/phase6Server.test.ts`).
2. **Neue Security-/Exploit-Tests:**
   - Zwei parallele WS-Verbindungen mit derselben `userId` (oder demselben `guestToken`) können keine doppelten Boss-Rewards verdienen; `aggregateRewardDeltas` dedupliziert pro Identität.
   - `GET /api/profile?guestToken=...` setzt kein Cookie und übernimmt keinen Query-Token.
   - Mutierendes `POST /api/shop/buy` mit fremder `Origin` oder falschem `Content-Type` wird mit `403`/`415` abgewiesen.
   - `POST /api/shop/buy` mit JSON `null` liefert `400` (kein `500`); Body >64 KB bricht sauber mit `413` ab.
   - Unbekannte `/api/does-not-exist`-Route liefert JSON `404` (auch wenn `dist/client/index.html` existiert).
   - Interner Fehler in einem Handler liefert generisches `500` ohne `err.message`-Leak.
   - `RateLimiter` entfernt abgelaufene Keys nach Ablauf des Zeitfensters.
   - Ungültiger `track` bei `/api/battlepass/claim` liefert `400`.
3. `src/server/index.ts` ist eine schlanke Composition Root ohne Inline-WS-Dispatch und ohne Rückwärts-Imports aus `src/server/api/index.ts`.
