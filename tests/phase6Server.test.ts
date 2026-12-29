import type http from 'node:http';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_VERSION } from '../src/shared/config.js';
import { createApiRouter } from '../src/server/api/index.js';
import { createGameServer } from '../src/server/index.js';
import { RoomManager } from '../src/server/roomManager.js';
import { AuthService } from '../src/server/services/authService.js';
import { BattlePassService } from '../src/server/services/battlePassService.js';
import {
  extractGuestToken,
  GUEST_COOKIE_NAME,
} from '../src/server/http/cookies.js';
import {
  GUEST_TTL_MS,
  GuestProgressService,
  isGuestExpired,
} from '../src/server/services/guestProgressService.js';
import { resolveJoinIdentity } from '../src/server/ws/wsGateway.js';
import { ShopService } from '../src/server/services/shopService.js';
import { InMemoryStorageRepository } from '../src/server/services/storageRepository.js';

function createMockHttpPair(options: {
  method: string;
  url: string;
  headers?: http.IncomingHttpHeaders;
  body?: unknown;
  remoteAddress?: string;
}) {
  const payload =
    options.body === undefined
      ? []
      : [
          typeof options.body === 'string'
            ? options.body
            : JSON.stringify(options.body),
        ];
  const reqStream = Readable.from(payload) as unknown as http.IncomingMessage;
  reqStream.method = options.method;
  reqStream.url = options.url;
  reqStream.headers = options.headers ?? {};
  (reqStream as any).socket = {
    remoteAddress: options.remoteAddress ?? '198.51.100.10',
  };

  let statusCode = 200;
  let headers: Record<string, string | string[]> = {};
  let rawBody = '';
  const resObj = {
    headersSent: false,
    writeHead(code: number, hdrs?: Record<string, string | string[]>) {
      statusCode = code;
      headers = hdrs ?? {};
      resObj.headersSent = true;
      return resObj;
    },
    end(chunk?: string | Buffer) {
      if (chunk) rawBody += chunk.toString();
    },
  };
  const resMock = resObj as unknown as http.ServerResponse;

  return {
    req: reqStream,
    res: resMock,
    getResult: () => ({
      statusCode,
      headers,
      json: rawBody ? JSON.parse(rawBody) : null,
    }),
  };
}

describe('Phase 6: Server Transport, Route Table, Guest Progress & Room Encapsulation', () => {
  const activeServers: Array<ReturnType<typeof createGameServer>> = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      await activeServers.pop()!.close();
    }
  });

  describe('GuestProgressService & guest token extraction', () => {
    it('enforces single isGuestExpired TTL rule consistently across ensureGuestToken, getGuestStatus, and claim', async () => {
      const start = 1_700_000_000_000;
      expect(
        isGuestExpired(
          { lastSeenAt: start, claimedByUserId: null },
          start + GUEST_TTL_MS
        )
      ).toBe(false);
      expect(
        isGuestExpired(
          { lastSeenAt: start, claimedByUserId: null },
          start + GUEST_TTL_MS + 1
        )
      ).toBe(true);
      expect(
        isGuestExpired(
          { lastSeenAt: start, claimedByUserId: 'user_1' },
          start + GUEST_TTL_MS + 10_000
        )
      ).toBe(false);

      const repo = new InMemoryStorageRepository();
      const service = new GuestProgressService(repo);
      const issued = await service.ensureGuestToken(undefined, start);

      await repo.upsertGuestProgress({
        ...issued.progress,
        bossTokens: 42,
        seasonXp: 120,
      });

      expect(
        await service.getGuestStatus(issued.guestToken, start + GUEST_TTL_MS + 1)
      ).toEqual({
        bossTokens: 0,
        seasonXp: 0,
        claimed: false,
      });

      const refreshed = await service.ensureGuestToken(
        issued.guestToken,
        start + GUEST_TTL_MS + 1
      );
      expect(refreshed.progress.bossTokens).toBe(0);
      expect(refreshed.progress.seasonXp).toBe(0);
    });

    it('extracts guest tokens according to route precedence rules', () => {
      const profileOrder = extractGuestToken(
        {
          cookieHeader: `${GUEST_COOKIE_NAME}=cookieTok`,
          headerToken: 'headerTok',
        },
        ['cookie', 'header']
      );
      expect(profileOrder).toEqual({ token: 'cookieTok', fromCookie: true });

      const headerFallback = extractGuestToken(
        {
          cookieHeader: '',
          headerToken: 'headerTok',
        },
        ['cookie', 'header']
      );
      expect(headerFallback).toEqual({ token: 'headerTok', fromCookie: false });

      const claimOrder = extractGuestToken(
        {
          bodyToken: 'bodyTok',
          cookieHeader: `${GUEST_COOKIE_NAME}=cookieTok`,
          headerToken: 'headerTok',
        },
        ['body', 'cookie', 'header']
      );
      expect(claimOrder).toEqual({ token: 'bodyTok', fromCookie: false });
    });
  });

  describe('resolveJoinIdentity & RoomManager encapsulation', () => {
    it('resolves authenticated user cosmetics/boosts and skips consuming boosts if socket aborts during session check', async () => {
      const repo = new InMemoryStorageRepository();
      const shopService = new ShopService(repo);
      const guestProgressService = new GuestProgressService(repo);
      await repo.createAccount({
        id: 'u_join_1',
        username: 'JoinPilot',
        bossTokens: 50,
        premiumGems: 0,
        totalBossKills: 0,
        ownedCosmetics: ['default', 'none', 'cyber_hex'],
        equippedSkin: 'cyber_hex',
        equippedTrail: 'none',
        activeBoosts: ['boost_xp_magnet'],
        globalXp: 0,
        talentRanks: {},
      });

      const authStub = {
        getSessionFromCookieHeader: vi.fn(async () => ({
          profile: (await repo.getAccountById('u_join_1'))!,
          authUser: {
            id: 'u_join_1',
            email: 'join@example.com',
            name: 'JoinPilot',
            emailVerified: true,
          },
          sessionToken: 'tok_1',
        })),
      };

      const abortedResult = await resolveJoinIdentity(
        {
          authService: authStub,
          guestProgressService,
          shopService,
        },
        {
          cookieHeader: 'better-auth.session_token=tok_1',
          isAborted: () => true,
        }
      );
      expect(abortedResult).toBeNull();
      expect((await repo.getAccountById('u_join_1'))!.activeBoosts).toEqual([
        'boost_xp_magnet',
      ]);

      const joined = await resolveJoinIdentity(
        {
          authService: authStub,
          guestProgressService,
          shopService,
        },
        {
          cookieHeader: 'better-auth.session_token=tok_1',
          isAborted: () => false,
        }
      );
      expect(joined).toEqual({
        userId: 'u_join_1',
        equippedSkin: 'cyber_hex',
        equippedTrail: 'none',
        activeRunBoosts: ['boost_xp_magnet'],
        talentRanks: {},
      });
      expect((await repo.getAccountById('u_join_1'))!.activeBoosts).toEqual([]);
    });

    it('updates live player cosmetics in rooms via RoomManager.updatePlayerCosmetics', () => {
      const manager = new RoomManager();
      const { room, player } = manager.joinPlayer({
        id: 'p_live',
        name: 'CosmeticUser',
        role: 'DD',
        userId: 'u_cos',
        equippedSkin: 'default',
        equippedTrail: 'none',
      });

      expect(manager.roomCount).toBe(1);
      expect(manager.getRoom(room.roomId)).toBe(room);

      manager.updatePlayerCosmetics('u_cos', 'cyber_hex', 'ion_trail');
      expect(player.equippedSkin).toBe('cyber_hex');
      expect(player.equippedTrail).toBe('ion_trail');
    });
  });

  describe('Declarative Route Table & Per-Server Rate Limiters', () => {
    it('serves /api/health via the API route table with roomCount and configVersion', async () => {
      const testPort = 30000 + Math.floor(Math.random() * 20000);
      const serverApp = createGameServer({ port: testPort });
      activeServers.push(serverApp);
      await serverApp.listen();

      const healthRes = await fetch(`http://127.0.0.1:${testPort}/api/health`);
      expect(healthRes.status).toBe(200);
      const data = (await healthRes.json()) as any;
      expect(data).toEqual({
        status: 'ok',
        rooms: 0,
        configVersion: CONFIG_VERSION,
      });
    });

    it('enforces required auth before rate limiting/body parsing and isolates rate limiters per router instance', async () => {
      const repo = new InMemoryStorageRepository();
      const guestProgressService = new GuestProgressService(repo);
      const shopService = new ShopService(repo);
      const battlePassService = new BattlePassService(repo);
      const roomManager = new RoomManager();

      await repo.createAccount({
        id: 'u_rate',
        username: 'RateTester',
        bossTokens: 0,
        premiumGems: 0,
        totalBossKills: 0,
        ownedCosmetics: ['default', 'none', 'cyber_hex'],
        equippedSkin: 'default',
        equippedTrail: 'none',
        activeBoosts: [],
        globalXp: 0,
        talentRanks: {},
      });

      const stubAuth = {
        getSessionFromHeaders: vi.fn(async (headers: http.IncomingHttpHeaders) => {
          if (headers.authorization === 'Bearer valid') {
            return {
              profile: (await repo.getAccountById('u_rate'))!,
              authUser: {
                id: 'u_rate',
                email: 'rate@example.com',
                name: 'RateTester',
                emailVerified: true,
              },
              sessionToken: 'valid',
            };
          }
          return null;
        }),
        getEnabledSocialProviders: () => [],
        handleHttpAuthRequest: vi.fn(async (_req, res: http.ServerResponse) => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        }),
      } as unknown as AuthService;

      const routerA = createApiRouter({
        authService: stubAuth,
        guestProgressService,
        shopService,
        battlePassService,
        roomManager,
      });
      const routerB = createApiRouter({
        authService: stubAuth,
        guestProgressService,
        shopService,
        battlePassService,
        roomManager,
      });

      // 1. Unauthenticated request to a protected route returns 401 before body parsing
      const unauthCall = createMockHttpPair({
        method: 'POST',
        url: '/api/shop/buy',
        body: { offerId: 'offer_skin_cyber_hex' },
      });
      const unauthHandled = await routerA.handleRequest(
        unauthCall.req,
        unauthCall.res,
        new URL('http://localhost/api/shop/buy')
      );
      expect(unauthHandled).toBe(true);
      expect(unauthCall.getResult()).toEqual({
        statusCode: 401,
        headers: expect.any(Object),
        json: { error: 'UNAUTHORIZED', message: 'Not authenticated.' },
      });

      // 2. Equip cosmetic via route table updates in-room player through RoomManager
      const { player } = roomManager.joinPlayer({
        id: 'p_equip',
        name: 'RateTester',
        role: 'DD',
        userId: 'u_rate',
      });
      const equipCall = createMockHttpPair({
        method: 'POST',
        url: '/api/shop/equip',
        headers: {
          authorization: 'Bearer valid',
          'content-type': 'application/json',
        },
        body: { itemId: 'cyber_hex' },
      });
      await routerB.handleRequest(
        equipCall.req,
        equipCall.res,
        new URL('http://localhost/api/shop/equip')
      );
      expect(equipCall.getResult().statusCode).toBe(200);
      expect(player.equippedSkin).toBe('cyber_hex');

      // 3. Exhaust user rate limit on routerA (30/min), then verify routerB remains unaffected
      for (let i = 0; i < 30; i++) {
        const okCall = createMockHttpPair({
          method: 'POST',
          url: '/api/battlepass/upgrade',
          headers: {
            authorization: 'Bearer valid',
            'content-type': 'application/json',
          },
        });
        await routerA.handleRequest(
          okCall.req,
          okCall.res,
          new URL('http://localhost/api/battlepass/upgrade')
        );
        // Insufficient gems -> 400 from BattlePassService, not 429
        expect(okCall.getResult().statusCode).toBe(400);
      }

      const throttledCall = createMockHttpPair({
        method: 'POST',
        url: '/api/battlepass/upgrade',
        headers: {
          authorization: 'Bearer valid',
          'content-type': 'application/json',
        },
      });
      await routerA.handleRequest(
        throttledCall.req,
        throttledCall.res,
        new URL('http://localhost/api/battlepass/upgrade')
      );
      expect(throttledCall.getResult().statusCode).toBe(429);

      const isolatedCallOnB = createMockHttpPair({
        method: 'POST',
        url: '/api/battlepass/upgrade',
        headers: {
          authorization: 'Bearer valid',
          'content-type': 'application/json',
        },
      });
      await routerB.handleRequest(
        isolatedCallOnB.req,
        isolatedCallOnB.res,
        new URL('http://localhost/api/battlepass/upgrade')
      );
      expect(isolatedCallOnB.getResult().statusCode).toBe(400);

      // 4. Exhaust auth IP rate limit on routerA (5/min), then verify routerB remains unaffected
      for (let i = 0; i < 5; i++) {
        const authOk = createMockHttpPair({
          method: 'POST',
          url: '/api/auth/sign-in/username',
        });
        await routerA.handleRequest(
          authOk.req,
          authOk.res,
          new URL('http://localhost/api/auth/sign-in/username')
        );
        expect(authOk.getResult().statusCode).toBe(200);
      }

      const authThrottled = createMockHttpPair({
        method: 'POST',
        url: '/api/auth/sign-in/username',
      });
      await routerA.handleRequest(
        authThrottled.req,
        authThrottled.res,
        new URL('http://localhost/api/auth/sign-in/username')
      );
      expect(authThrottled.getResult().statusCode).toBe(429);

      const authIsolatedB = createMockHttpPair({
        method: 'POST',
        url: '/api/auth/sign-in/username',
      });
      await routerB.handleRequest(
        authIsolatedB.req,
        authIsolatedB.res,
        new URL('http://localhost/api/auth/sign-in/username')
      );
      expect(authIsolatedB.getResult().statusCode).toBe(200);
    });
  });
});
