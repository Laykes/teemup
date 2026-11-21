import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { RATE_LIMITED_AUTH_PATHS } from '../src/server/api/index.js';
import { MAX_JSON_BODY_BYTES } from '../src/server/http/bodyParser.js';
import { RateLimiter } from '../src/server/http/rateLimiter.js';
import {
  createGameServer,
  WS_CLOSE_GUEST_CLAIMED,
  WS_CLOSE_SESSION_REPLACED,
} from '../src/server/index.js';
import { RoomManager } from '../src/server/roomManager.js';
import { BetterAuthSetup } from '../src/server/services/betterAuth.js';
import { sendAuthEmail } from '../src/server/services/emailService.js';
import {
  GuestProgressService,
  hashGuestToken,
} from '../src/server/services/guestProgressService.js';
import {
  aggregateRewardDeltas,
  RewardService,
} from '../src/server/services/rewardService.js';
import {
  InMemoryStorageRepository,
  SqliteStorageRepository,
} from '../src/server/services/storageRepository.js';

function randomPort(): number {
  return 31000 + Math.floor(Math.random() * 20000);
}

function toCookieHeader(setCookies: string[]): string {
  return setCookies
    .map((entry) => entry.split(';')[0]?.trim() ?? '')
    .filter((pair) => pair.length > 0 && !pair.endsWith('='))
    .join('; ');
}

async function registerUserViaHttp(
  baseUrl: string,
  params: { email: string; username: string; password: string }
): Promise<{ userId: string; cookieHeader: string }> {
  const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: baseUrl,
    },
    body: JSON.stringify({
      email: params.email,
      username: params.username,
      name: params.username,
      password: params.password,
    }),
  });
  expect(res.status).toBe(200);
  const data = (await res.json()) as any;
  return {
    userId: String(data.user.id),
    cookieHeader: toCookieHeader(res.headers.getSetCookie()),
  };
}

function waitForMessage(
  ws: WebSocket,
  predicate: (msg: any) => boolean,
  timeoutMs = 3000
): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);
    const onMsg = (data: WebSocket.RawData) => {
      const parsed = JSON.parse(data.toString());
      if (predicate(parsed)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(parsed);
      }
    };
    ws.on('message', onMsg);
  });
}

describe('Phase 2: Security, Exploit Fixes & Server Hardening', () => {
  const activeServers: Array<ReturnType<typeof createGameServer>> = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (activeServers.length > 0) {
      await activeServers.pop()!.close();
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  describe('1. Config Secrets & Better Auth Proxy Headers', () => {
    it('.env.example does not ship a valid >= 32-char BETTER_AUTH_SECRET', () => {
      const envExamplePath = path.resolve(process.cwd(), '.env.example');
      const content = fs.readFileSync(envExamplePath, 'utf-8');
      const match = content.match(/^BETTER_AUTH_SECRET=(.*)$/m);
      expect(match).not.toBeNull();
      const rawVal = (match?.[1] ?? '').trim().replace(/^["']|["']$/g, '');
      expect(rawVal.length < 32 || /^CHANGE_ME/i.test(rawVal)).toBe(true);
    });

    it('rejects empty and CHANGE_ME placeholder secrets in production and respects TRUSTED_PROXIES env', async () => {
      const sqliteRepo = new SqliteStorageRepository(':memory:');
      try {
        expect(
          () =>
            new BetterAuthSetup({
              repo: sqliteRepo,
              env: {
                NODE_ENV: 'production',
                BETTER_AUTH_SECRET: '',
              },
            })
        ).toThrow(/BETTER_AUTH_SECRET/);

        expect(
          () =>
            new BetterAuthSetup({
              repo: sqliteRepo,
              env: {
                NODE_ENV: 'production',
                BETTER_AUTH_SECRET: 'CHANGE_ME_GENERATE_WITH_OPENSSL_RAND_BASE64_32',
              },
            })
        ).toThrow(/BETTER_AUTH_SECRET/);
      } finally {
        await sqliteRepo.close();
      }

      const repo = new InMemoryStorageRepository();
      const setupFromEnv = new BetterAuthSetup({
        repo,
        env: {
          NODE_ENV: 'test',
          TRUSTED_PROXIES: '127.0.0.1, 10.0.0.1',
        },
      });
      expect(setupFromEnv.auth.options.advanced?.trustedProxyHeaders).toBe(true);
      await setupFromEnv.close();

      const setupDisabled = new BetterAuthSetup({
        repo,
        trustedProxies: [],
        env: { NODE_ENV: 'test' },
      });
      expect(setupDisabled.auth.options.advanced?.trustedProxyHeaders).toBe(false);
      await setupDisabled.close();
    });

    it('passes AbortSignal timeout to fetch in sendAuthEmail when RESEND_API_KEY is set', async () => {
      const origKey = process.env.RESEND_API_KEY;
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response(JSON.stringify({ id: 'ok' }), { status: 200 }));

      try {
        process.env.RESEND_API_KEY = 're_test_key';
        await sendAuthEmail({
          to: 'user@example.com',
          subject: 'Test',
          text: 'Hello',
        });

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const init = fetchSpy.mock.calls[0]?.[1];
        expect(init?.signal).toBeInstanceOf(AbortSignal);
      } finally {
        if (origKey !== undefined) {
          process.env.RESEND_API_KEY = origKey;
        } else {
          delete process.env.RESEND_API_KEY;
        }
      }
    });
  });

  describe('2. Boss-Reward Multi-Socket Exploit Prevention', () => {
    it('enforces single active WS session per userId and evicts previous socket with 4001', async () => {
      const port = randomPort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const app = createGameServer({ port });
      activeServers.push(app);
      await app.listen();

      const { userId, cookieHeader } = await registerUserViaHttp(baseUrl, {
        email: 'multi@example.com',
        username: 'MultiPilot',
        password: 'password123',
      });

      const ws1 = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { Cookie: cookieHeader, Origin: baseUrl },
      });
      await new Promise<void>((resolve) => ws1.once('open', resolve));
      const w1Promise = waitForMessage(ws1, (m) => m.type === 'welcome');
      ws1.send(JSON.stringify({ type: 'join', name: 'MultiPilot', role: 'DD' }));
      const w1 = await w1Promise;

      const ws1ClosePromise = new Promise<{ code: number; reason: string }>(
        (resolve) => {
          ws1.once('close', (code, reason) =>
            resolve({ code, reason: reason.toString() })
          );
        }
      );

      // Second socket joins with the same authenticated userId
      const ws2 = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { Cookie: cookieHeader, Origin: baseUrl },
      });
      await new Promise<void>((resolve) => ws2.once('open', resolve));
      const w2Promise = waitForMessage(ws2, (m) => m.type === 'welcome');
      ws2.send(JSON.stringify({ type: 'join', name: 'MultiPilot', role: 'DD' }));
      const w2 = await w2Promise;

      const ws1Close = await ws1ClosePromise;
      expect(ws1Close.code).toBe(WS_CLOSE_SESSION_REPLACED);

      // Room has only ONE human player for this userId (w2), NOT both w1 & w2
      const room = app.roomManager.getRoom(w2.roomId)!;
      const matchingHumans = Array.from(room.players.values()).filter(
        (p) => !p.isBot && p.userId === userId
      );
      expect(matchingHumans).toHaveLength(1);
      expect(matchingHumans[0].id).toBe(w2.playerId);
      expect(room.players.has(w1.playerId)).toBe(false);

      ws2.close();
    });

    it('enforces single active WS session per guestToken and deduplicates rewards in RewardService', async () => {
      const port = randomPort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const app = createGameServer({ port });
      activeServers.push(app);
      await app.listen();

      const ws1 = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { Origin: baseUrl },
      });
      await new Promise<void>((resolve) => ws1.once('open', resolve));
      const w1Promise = waitForMessage(ws1, (m) => m.type === 'welcome');
      ws1.send(JSON.stringify({ type: 'join', name: 'Guest1', role: 'TANK' }));
      const w1 = await w1Promise;
      expect(w1.guestToken).toHaveLength(64);

      const ws1ClosePromise = new Promise<number>((resolve) => {
        ws1.once('close', (code) => resolve(code));
      });

      const ws2 = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { Origin: baseUrl },
      });
      await new Promise<void>((resolve) => ws2.once('open', resolve));
      const w2Promise = waitForMessage(ws2, (m) => m.type === 'welcome');
      ws2.send(
        JSON.stringify({
          type: 'join',
          name: 'Guest2',
          role: 'HEAL',
          guestToken: w1.guestToken,
        })
      );
      const w2 = await w2Promise;
      expect(w2.guestToken).toBe(w1.guestToken);
      expect(await ws1ClosePromise).toBe(WS_CLOSE_SESSION_REPLACED);

      const room = app.roomManager.getRoom(w2.roomId)!;
      const guestHash = hashGuestToken(w1.guestToken);
      const matchingGuests = Array.from(room.players.values()).filter(
        (p) => !p.isBot && p.guestTokenHash === guestHash
      );
      expect(matchingGuests).toHaveLength(1);
      expect(matchingGuests[0].id).toBe(w2.playerId);

      // Defense-in-depth: even if duplicate participants reach RewardService, only 1x is credited
      const { users, guests } = aggregateRewardDeltas(
        [
          { id: 's1', userId: 'u_dup' },
          { id: 's2', userId: 'u_dup' },
          { id: 's3', userId: 'u_dup' },
          { id: 'g1', guestTokenHash: guestHash },
          { id: 'g2', guestTokenHash: guestHash },
          { id: 'g3', guestTokenHash: guestHash },
        ],
        { bossTokens: 25, seasonXp: 150 }
      );
      expect(users).toEqual([
        { userId: 'u_dup', bossTokens: 25, seasonXp: 150, bossKills: 1 },
      ]);
      expect(guests).toEqual([
        { guestTokenHash: guestHash, bossTokens: 25, seasonXp: 150 },
      ]);

      const repo = new InMemoryStorageRepository();
      const guestSvc = new GuestProgressService(repo);
      const rewardSvc = new RewardService(repo);
      const g = await guestSvc.ensureGuestToken();
      await rewardSvc.grantBossKillRewardsBatch(
        [
          { id: 'sock1', guestTokenHash: g.guestTokenHash },
          { id: 'sock2', guestTokenHash: g.guestTokenHash },
          { id: 'sock3', guestTokenHash: g.guestTokenHash },
        ],
        { bossTokens: 20, seasonXp: 100 }
      );
      const storedGuest = await repo.getGuestProgress(g.guestTokenHash);
      expect(storedGuest?.bossTokens).toBe(20);
      expect(storedGuest?.seasonXp).toBe(100);

      ws2.close();
    });
  });

  describe('3. Guest Token Leak, Session Fixation & Mid-Session Claim', () => {
    it('ignores ?guestToken= query param and emits no Set-Cookie on GET /api/profile', async () => {
      const port = randomPort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const app = createGameServer({ port });
      activeServers.push(app);
      await app.listen();

      const guest = await app.guestProgressService.ensureGuestToken();
      await app.rewardService.grantBossKillRewardsBatch(
        [{ id: 'p1', guestTokenHash: guest.guestTokenHash }],
        { bossTokens: 40, seasonXp: 200 }
      );

      const queryRes = await fetch(
        `${baseUrl}/api/profile?guestToken=${guest.guestToken}`
      );
      expect(queryRes.status).toBe(200);
      expect(queryRes.headers.getSetCookie()).toEqual([]);
      const queryData = (await queryRes.json()) as any;
      expect(queryData.guestProgress).toBeNull();
      expect(queryData.guest).toBeNull();

      // Header works, still without Set-Cookie on GET
      const headerRes = await fetch(`${baseUrl}/api/profile`, {
        headers: { 'x-guest-token': guest.guestToken },
      });
      expect(headerRes.status).toBe(200);
      expect(headerRes.headers.getSetCookie()).toEqual([]);
      const headerData = (await headerRes.json()) as any;
      expect(headerData.guestProgress).toEqual({
        bossTokens: 40,
        seasonXp: 200,
        claimed: false,
      });
    });

    it('does not persist client-invented 64-hex guest tokens and mints fresh server tokens', async () => {
      const repo = new InMemoryStorageRepository();
      const guestSvc = new GuestProgressService(repo);
      const forgedToken = 'a'.repeat(64);
      const forgedHash = hashGuestToken(forgedToken);

      const issued = await guestSvc.ensureGuestToken(forgedToken);
      expect(issued.guestToken).not.toBe(forgedToken);
      expect(issued.guestToken).toHaveLength(64);
      expect(await repo.getGuestProgress(forgedHash)).toBeNull();
      expect(await repo.getGuestProgress(issued.guestTokenHash)).not.toBeNull();
    });

    it('disconnects an active guest WS session when claimed mid-session via /api/auth/claim-guest', async () => {
      const port = randomPort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const app = createGameServer({ port });
      activeServers.push(app);
      await app.listen();

      const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { Origin: baseUrl },
      });
      await new Promise<void>((resolve) => ws.once('open', resolve));
      const welcomePromise = waitForMessage(ws, (m) => m.type === 'welcome');
      ws.send(JSON.stringify({ type: 'join', name: 'MidClaim', role: 'DD' }));
      const welcome = await welcomePromise;
      const guestToken = welcome.guestToken as string;

      const wsClosePromise = new Promise<number>((resolve) => {
        ws.once('close', (code) => resolve(code));
      });

      const { cookieHeader } = await registerUserViaHttp(baseUrl, {
        email: 'midclaim@example.com',
        username: 'MidClaimUser',
        password: 'password123',
      });

      const claimRes = await fetch(`${baseUrl}/api/auth/claim-guest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ guestToken }),
      });
      expect(claimRes.status).toBe(200);
      expect(await wsClosePromise).toBe(WS_CLOSE_GUEST_CLAIMED);

      const room = app.roomManager.getRoom(welcome.roomId);
      expect(room?.players.has(welcome.playerId)).toBe(false);
    });
  });

  describe('4. CSRF Origin, Content-Type, Body Parser, 404/405 & Error Sanitization', () => {
    it('enforces Origin (403), Content-Type (415), plain-object JSON (400), and 64 KiB byte cap (413)', async () => {
      const port = randomPort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const app = createGameServer({ port });
      activeServers.push(app);
      await app.listen();

      const { cookieHeader } = await registerUserViaHttp(baseUrl, {
        email: 'csrf@example.com',
        username: 'CsrfPilot',
        password: 'password123',
      });

      // 1. Foreign Origin -> 403
      const badOriginRes = await fetch(`${baseUrl}/api/shop/buy`, {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example.com',
          'Content-Type': 'application/json',
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ offerId: 'offer_skin_cyber_hex' }),
      });
      expect(badOriginRes.status).toBe(403);
      expect(((await badOriginRes.json()) as any).error).toBe('FORBIDDEN_ORIGIN');

      // 2. Wrong Content-Type -> 415
      const badCtRes = await fetch(`${baseUrl}/api/shop/buy`, {
        method: 'POST',
        headers: {
          Origin: baseUrl,
          'Content-Type': 'text/plain',
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ offerId: 'offer_skin_cyber_hex' }),
      });
      expect(badCtRes.status).toBe(415);
      expect(((await badCtRes.json()) as any).error).toBe('UNSUPPORTED_MEDIA_TYPE');

      // 3. JSON null / array / primitive -> 400 (never 500)
      for (const badBody of ['null', '[]', '"text"', '42']) {
        const badJsonRes = await fetch(`${baseUrl}/api/shop/buy`, {
          method: 'POST',
          headers: {
            Origin: baseUrl,
            'Content-Type': 'application/json',
            Cookie: cookieHeader,
          },
          body: badBody,
        });
        expect(badJsonRes.status).toBe(400);
        expect(((await badJsonRes.json()) as any).error).toBe('INVALID_JSON');
      }

      // 4. Multi-byte UTF-8 body > 64 KiB (< 65536 chars!) -> 413
      const multiByteOversized = JSON.stringify({
        offerId: 'ä'.repeat(Math.floor(MAX_JSON_BODY_BYTES / 2) + 100),
      });
      expect(multiByteOversized.length).toBeLessThan(MAX_JSON_BODY_BYTES);
      expect(Buffer.byteLength(multiByteOversized, 'utf8')).toBeGreaterThan(
        MAX_JSON_BODY_BYTES
      );
      const tooLargeRes = await fetch(`${baseUrl}/api/shop/buy`, {
        method: 'POST',
        headers: {
          Origin: baseUrl,
          'Content-Type': 'application/json',
          Cookie: cookieHeader,
        },
        body: multiByteOversized,
      });
      expect(tooLargeRes.status).toBe(413);
      expect(((await tooLargeRes.json()) as any).error).toBe('PAYLOAD_TOO_LARGE');

      // 5. Chunked streaming body > 64 KiB (no Content-Length) -> 413
      const oversizedStream = new ReadableStream({
        start(controller) {
          const chunk = new TextEncoder().encode('x'.repeat(16_384));
          for (let i = 0; i < 6; i++) {
            controller.enqueue(chunk);
          }
          controller.close();
        },
      });
      const chunkedRes = await fetch(`${baseUrl}/api/shop/buy`, {
        method: 'POST',
        headers: {
          Origin: baseUrl,
          'Content-Type': 'application/json',
          Cookie: cookieHeader,
        },
        body: oversizedStream,
        // @ts-expect-error Node fetch requires duplex for streaming request bodies
        duplex: 'half',
      });
      expect(chunkedRes.status).toBe(413);
    });

    it('returns JSON 404/405 for unknown/wrong-method /api/* even when dist/client/index.html exists and sets security headers on static assets', async () => {
      const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'teemup-static-'));
      tempDirs.push(staticDir);
      fs.writeFileSync(
        path.join(staticDir, 'index.html'),
        '<!doctype html><html><body>SPA</body></html>'
      );

      const port = randomPort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const app = createGameServer({ port, staticDir });
      activeServers.push(app);
      await app.listen();

      // Unknown /api/* returns JSON 404, NOT 200 index.html
      const notFoundRes = await fetch(`${baseUrl}/api/does-not-exist`);
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.headers.get('content-type')).toContain(
        'application/json'
      );
      expect(await notFoundRes.json()).toEqual({
        error: 'NOT_FOUND',
        message: 'API route not found.',
      });

      // Wrong HTTP method on known API route returns JSON 405 with Allow header
      const wrongMethodRes = await fetch(`${baseUrl}/api/shop/buy`, {
        method: 'GET',
      });
      expect(wrongMethodRes.status).toBe(405);
      expect(wrongMethodRes.headers.get('allow')).toContain('POST');
      expect(((await wrongMethodRes.json()) as any).error).toBe(
        'METHOD_NOT_ALLOWED'
      );

      // Static GET & HEAD work and include security headers; POST / is rejected (405)
      const staticGet = await fetch(`${baseUrl}/`);
      expect(staticGet.status).toBe(200);
      expect(staticGet.headers.get('x-content-type-options')).toBe('nosniff');
      expect(staticGet.headers.get('x-frame-options')).toBe('DENY');
      expect(staticGet.headers.get('referrer-policy')).toBe(
        'strict-origin-when-cross-origin'
      );
      expect(await staticGet.text()).toContain('SPA');

      const staticHead = await fetch(`${baseUrl}/`, { method: 'HEAD' });
      expect(staticHead.status).toBe(200);
      expect(await staticHead.text()).toBe('');

      const staticPost = await fetch(`${baseUrl}/`, { method: 'POST' });
      expect(staticPost.status).toBe(405);
    });

    it('sanitizes 500 internal errors and WS JOIN_FAILED without leaking raw err.message', async () => {
      const port = randomPort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const app = createGameServer({ port });
      activeServers.push(app);
      await app.listen();

      const { cookieHeader } = await registerUserViaHttp(baseUrl, {
        email: 'err500@example.com',
        username: 'ErrPilot',
        password: 'password123',
      });

      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      vi.spyOn(app.shopService, 'buyItem').mockRejectedValueOnce(
        new Error('SQL_SECRET_INTERNAL_TABLE_LEAK')
      );

      const res = await fetch(`${baseUrl}/api/shop/buy`, {
        method: 'POST',
        headers: {
          Origin: baseUrl,
          'Content-Type': 'application/json',
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ offerId: 'offer_skin_cyber_hex' }),
      });
      expect(res.status).toBe(500);
      const body = (await res.json()) as any;
      expect(body).toEqual({
        error: 'INTERNAL_ERROR',
        message: 'Internal server error.',
      });
      expect(JSON.stringify(body)).not.toContain('SQL_SECRET_INTERNAL_TABLE_LEAK');
      expect(consoleErrorSpy).toHaveBeenCalled();

      // WS JOIN_FAILED sanitization
      vi.spyOn(app.guestProgressService, 'ensureGuestToken').mockRejectedValueOnce(
        new Error('PG_PASSWORD_LEAK_ON_JOIN')
      );
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { Origin: baseUrl },
      });
      await new Promise<void>((resolve) => ws.once('open', resolve));
      const errPromise = waitForMessage(
        ws,
        (m) => m.type === 'error' && m.code === 'JOIN_FAILED'
      );
      ws.send(JSON.stringify({ type: 'join', name: 'FailJoin', role: 'DD' }));
      const joinErr = await errPromise;
      expect(joinErr.message).toBe('Failed to join room.');
      expect(joinErr.message).not.toContain('PG_PASSWORD_LEAK_ON_JOIN');
      ws.close();
    });

    it('rejects invalid battlepass track with 400 INVALID_TRACK', async () => {
      const port = randomPort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const app = createGameServer({ port });
      activeServers.push(app);
      await app.listen();

      const { userId, cookieHeader } = await registerUserViaHttp(baseUrl, {
        email: 'bptrack@example.com',
        username: 'TrackPilot',
        password: 'password123',
      });
      await app.battlePassService.addSeasonXp(userId, 500);

      for (const badTrack of ['INVALID', 'free', '', 123, null, undefined]) {
        const res = await fetch(`${baseUrl}/api/battlepass/claim`, {
          method: 'POST',
          headers: {
            Origin: baseUrl,
            'Content-Type': 'application/json',
            Cookie: cookieHeader,
          },
          body: JSON.stringify({ tier: 1, track: badTrack }),
        });
        expect(res.status).toBe(400);
        const data = (await res.json()) as any;
        expect(data.error).toBe('INVALID_TRACK');
      }
    });
  });

  describe('5. Rate Limiter Memory Safety & Extended Endpoint Coverage', () => {
    it('prunes expired keys after window elapses and enforces maxKeys cap', () => {
      const limiter = new RateLimiter(1_000, 5, {
        maxKeys: 3,
        sweepIntervalMs: 1_000,
      });

      expect(limiter.isAllowed('ip-1', 5, 1_000)).toBe(true);
      expect(limiter.isAllowed('ip-2', 5, 1_000)).toBe(true);
      expect(limiter.size).toBe(2);

      // Advance past window -> automatic sweep prunes expired keys ip-1 & ip-2
      expect(limiter.isAllowed('ip-3', 5, 2_500)).toBe(true);
      expect(limiter.size).toBe(1);

      // Explicit prune removes ip-3 once expired
      expect(limiter.prune(4_000)).toBe(1);
      expect(limiter.size).toBe(0);

      // Hard maxKeys eviction prevents OOM under IP flood
      for (let i = 0; i < 10; i++) {
        limiter.isAllowed(`flood-${i}`, 5, 5_000);
      }
      expect(limiter.size).toBeLessThanOrEqual(3);
    });

    it('rate-limits extended auth endpoints and GET /api/profile', async () => {
      for (const p of [
        '/api/auth/reset-password',
        '/api/auth/change-password',
        '/api/auth/change-email',
        '/api/auth/delete-user',
        '/api/auth/is-username-available',
      ]) {
        expect(RATE_LIMITED_AUTH_PATHS.has(p)).toBe(true);
      }

      const port = randomPort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const app = createGameServer({ port });
      activeServers.push(app);
      await app.listen();

      // 5 attempts allowed, 6th returns 429 on /api/auth/is-username-available
      for (let i = 0; i < 5; i++) {
        const res = await fetch(`${baseUrl}/api/auth/is-username-available`, {
          method: 'POST',
          headers: {
            Origin: baseUrl,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ username: `User_${i}` }),
        });
        expect(res.status).not.toBe(429);
      }
      const authBlocked = await fetch(`${baseUrl}/api/auth/is-username-available`, {
        method: 'POST',
        headers: {
          Origin: baseUrl,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ username: 'User_99' }),
      });
      expect(authBlocked.status).toBe(429);

      // GET /api/profile is rate-limited at 60/min per IP
      for (let i = 0; i < 60; i++) {
        const res = await fetch(`${baseUrl}/api/profile`);
        expect(res.status).toBe(200);
      }
      const profileBlocked = await fetch(`${baseUrl}/api/profile`);
      expect(profileBlocked.status).toBe(429);
    });
  });

  describe('6. WS Pre-Parse Limit, Heartbeat Reaper & Crash Isolation', () => {
    it('enforces pre-parse raw message rate limit before JSON parsing', async () => {
      const port = randomPort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const app = createGameServer({ port, maxWsMessagesPerSec: 5 });
      activeServers.push(app);
      await app.listen();

      const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { Origin: baseUrl },
      });
      await new Promise<void>((resolve) => ws.once('open', resolve));

      const responses: any[] = [];
      ws.on('message', (data) => {
        responses.push(JSON.parse(data.toString()));
      });

      // Send 8 invalid non-JSON frames; first 5 reach parser (INVALID_MESSAGE), next 3 rejected pre-parse (RATE_LIMITED)
      for (let i = 0; i < 8; i++) {
        ws.send('not-valid-json{{{');
      }

      await new Promise((r) => setTimeout(r, 80));
      const invalidCount = responses.filter(
        (m) => m.type === 'error' && m.code === 'INVALID_MESSAGE'
      ).length;
      const rateLimitedCount = responses.filter(
        (m) => m.type === 'error' && m.code === 'RATE_LIMITED'
      ).length;

      expect(invalidCount).toBe(5);
      expect(rateLimitedCount).toBe(3);

      ws.close();
    });

    it('reaps half-open WebSockets that fail to answer ping with pong and frees IP/room slots', async () => {
      const port = randomPort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const app = createGameServer({ port, wsHeartbeatIntervalMs: 40 });
      activeServers.push(app);
      await app.listen();

      // Disable automatic pong replies to simulate a dead half-open client
      const deadWs = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { Origin: baseUrl },
        autoPong: false,
      });
      await new Promise<void>((resolve) => deadWs.once('open', resolve));

      const welcomePromise = waitForMessage(deadWs, (m) => m.type === 'welcome');
      deadWs.send(JSON.stringify({ type: 'join', name: 'HalfOpen', role: 'DD' }));
      const welcome = await welcomePromise;
      expect(app.wsGateway.getActiveConnectionCount()).toBe(1);

      // Should be terminated after ~2 heartbeat intervals (~80-120ms)
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('Half-open WebSocket was not reaped')),
          1000
        );
        deadWs.once('close', () => {
          clearTimeout(timeout);
          resolve();
        });
      });

      await new Promise((r) => setTimeout(r, 20));
      expect(app.wsGateway.getActiveConnectionCount()).toBe(0);
      expect(
        app.roomManager.getRoom(welcome.roomId)?.players.has(welcome.playerId)
      ).toBe(false);
    });

    it('handles malformed Host headers without crashing the HTTP server', async () => {
      const port = randomPort();
      const app = createGameServer({ port });
      activeServers.push(app);
      await app.listen();

      const rawResponse = await new Promise<string>((resolve, reject) => {
        const socket = net.connect(port, '127.0.0.1', () => {
          socket.write('GET /api/health HTTP/1.1\r\nHost: bad host:99999\r\nConnection: close\r\n\r\n');
        });
        let buf = '';
        socket.on('data', (chunk) => {
          buf += chunk.toString('utf8');
        });
        socket.on('end', () => resolve(buf));
        socket.on('error', reject);
      });

      expect(rawResponse).toMatch(/^HTTP\/1\.1 400 /);

      // Server remains healthy afterwards
      const health = await fetch(`http://127.0.0.1:${port}/api/health`);
      expect(health.status).toBe(200);
    });

    it('isolates room.step() exceptions in RoomManager.startLoop() and delays loop startup until listen()', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      // 1. Loop is not running before listen()
      const port = randomPort();
      const app = createGameServer({ port });
      activeServers.push(app);
      const { room } = app.roomManager.joinPlayer({
        name: 'PreListen',
        role: 'DD',
      });
      const initialTick = room.tick;
      await new Promise((r) => setTimeout(r, 80));
      expect(room.tick).toBe(initialTick);

      // 2. RoomManager.startLoop() catches room.step() errors and keeps stepping
      const manager = new RoomManager();
      const { room: r1 } = manager.joinPlayer({ name: 'P1', role: 'DD' });
      let stepCalls = 0;
      const origStep = r1.step.bind(r1);
      vi.spyOn(r1, 'step').mockImplementation((dt) => {
        stepCalls++;
        if (stepCalls === 1) {
          throw new Error('Simulated room step failure');
        }
        origStep(dt);
      });

      manager.startLoop();
      await new Promise((r) => setTimeout(r, 120));
      manager.stopLoop();

      expect(stepCalls).toBeGreaterThanOrEqual(2);
      expect(consoleErrorSpy).toHaveBeenCalled();
    });
  });
});
