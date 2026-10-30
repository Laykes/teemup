import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  BATTLE_PASS_TIERS,
  COSMETIC_ITEMS,
  getCurrentBattlePassTier,
  SEASON_CONFIG,
  SHOP_OFFERS,
  validateCosmeticsCatalog,
  type ShopOfferDefinition,
} from '../src/shared/cosmetics.js';
import {
  AuthService,
  GUEST_TTL_MS,
  SESSION_TTL_MS,
  ServiceError,
} from '../src/server/services/authService.js';
import { BattlePassService } from '../src/server/services/battlePassService.js';
import { RewardService } from '../src/server/services/rewardService.js';
import { ShopService } from '../src/server/services/shopService.js';
import {
  InMemoryStorageRepository,
  SqliteStorageRepository,
} from '../src/server/services/storageRepository.js';
import { GameWorld } from '../src/server/gameWorld.js';
import { getPlayerStats } from '../src/server/systems/perkSystem.js';
import { grantXp } from '../src/server/systems/xpSystem.js';
import {
  createGameServer,
  isWsOriginAllowed,
  WS_MAX_CHOOSE_PERK_PER_SEC,
  WS_MAX_CONNECTIONS_PER_IP,
  WS_MAX_PAYLOAD_BYTES,
  WS_MAX_PINGS_PER_SEC,
} from '../src/server/index.js';
import { authRateLimiter, getClientIp } from '../src/server/api/index.js';

describe('Phase 5: Meta-Progression, Dual-Currency, Shop & Battle Pass', () => {
  describe('1. Auth & Sessions (InMemoryStorageRepository)', () => {
    let repo: InMemoryStorageRepository;
    let auth: AuthService;

    beforeEach(() => {
      repo = new InMemoryStorageRepository();
      auth = new AuthService(repo);
    });

    it('registers a new user and creates session', async () => {
      const res = await auth.register({
        username: 'Hero_01',
        password: 'securePassword123',
      });

      expect(res.profile.username).toBe('Hero_01');
      expect(res.profile.bossTokens).toBe(0);
      expect(res.profile.premiumGems).toBe(0);
      expect(res.profile.ownedCosmetics).toContain('default');
      expect(res.profile.ownedCosmetics).toContain('none');
      expect(res.sessionToken).toBeDefined();

      const verified = auth.verifySession(res.sessionToken);
      expect(verified).not.toBeNull();
      expect(verified?.username).toBe('Hero_01');
    });

    it('rejects duplicate usernames case-insensitively', async () => {
      await auth.register({ username: 'PlayerOne', password: 'password123' });

      await expect(
        auth.register({ username: 'playerone', password: 'password456' })
      ).rejects.toThrow('Dieser Benutzername ist bereits vergeben.');

      await expect(
        auth.register({ username: 'PLAYERONE', password: 'password789' })
      ).rejects.toThrow('Dieser Benutzername ist bereits vergeben.');
    });

    it('rejects invalid usernames and weak passwords', async () => {
      await expect(
        auth.register({ username: 'no', password: 'password123' })
      ).rejects.toThrow('Benutzername muss 3 bis 16 Zeichen lang sein');

      await expect(
        auth.register({ username: 'invalid name!', password: 'password123' })
      ).rejects.toThrow('Benutzername muss 3 bis 16 Zeichen lang sein');

      await expect(
        auth.register({ username: 'validUser', password: 'short' })
      ).rejects.toThrow('Passwort muss mindestens 8 Zeichen lang sein');
    });

    it('logs in successfully with correct credentials and rejects incorrect ones', async () => {
      await auth.register({ username: 'testUser', password: 'validPassword123' });

      const loginRes = await auth.login({
        username: 'testUser',
        password: 'validPassword123',
      });
      expect(loginRes.profile.username).toBe('testUser');
      expect(loginRes.sessionToken).toBeDefined();

      await expect(
        auth.login({ username: 'testUser', password: 'wrongPassword!' })
      ).rejects.toThrow('Ungültiger Benutzername oder Passwort.');

      await expect(
        auth.login({ username: 'nonExistent', password: 'validPassword123' })
      ).rejects.toThrow('Ungültiger Benutzername oder Passwort.');
    });

    it('expires sessions after 30 days', async () => {
      const now = Date.now();
      const res = await auth.register({
        username: 'sessionUser',
        password: 'password123',
        nowMs: now,
      });

      expect(auth.verifySession(res.sessionToken, now + 1000)).not.toBeNull();
      expect(
        auth.verifySession(res.sessionToken, now + SESSION_TTL_MS + 1000)
      ).toBeNull();
    });

    it('logs out and revokes session', async () => {
      const res = await auth.register({
        username: 'logoutUser',
        password: 'password123',
      });
      expect(auth.verifySession(res.sessionToken)).not.toBeNull();

      auth.logout(res.sessionToken);
      expect(auth.verifySession(res.sessionToken)).toBeNull();
    });
  });

  describe('2. Guest Progress & Claim', () => {
    let repo: InMemoryStorageRepository;
    let auth: AuthService;
    let rewardService: RewardService;

    beforeEach(() => {
      repo = new InMemoryStorageRepository();
      auth = new AuthService(repo);
      rewardService = new RewardService(repo);
    });

    it('issues a random 32-byte guest token and stores server-side balance', () => {
      const guest = auth.ensureGuestToken();
      expect(guest.guestToken).toHaveLength(64);
      expect(guest.progress.bossTokens).toBe(0);
      expect(guest.progress.seasonXp).toBe(0);
    });

    it('guest earns boss kill rewards and claims them on registration (single claim only)', async () => {
      const guest = auth.ensureGuestToken();
      rewardService.grantBossKillRewardsBatch(
        [{ id: 'p_1', guestTokenHash: guest.guestTokenHash }],
        { bossTokens: 25, seasonXp: 150 }
      );

      const statusBefore = auth.getGuestStatus(guest.guestToken);
      expect(statusBefore?.bossTokens).toBe(25);
      expect(statusBefore?.seasonXp).toBe(150);
      expect(statusBefore?.claimed).toBe(false);

      // Register and claim guest progress
      const reg = await auth.register({
        username: 'ExGuestUser',
        password: 'password123',
        guestToken: guest.guestToken,
      });

      expect(reg.profile.bossTokens).toBe(25);
      expect(reg.seasonProgress.seasonXp).toBe(150);
      expect(reg.claimedGuest).toEqual({ bossTokens: 25, seasonXp: 150 });

      // Second claim attempt must fail
      expect(() =>
        auth.claimGuestProgress(reg.profile.id, guest.guestToken)
      ).toThrow('Gast-Fortschritt wurde bereits übernommen.');
    });

    it('rejects claim if guest progress has expired after 7 days of inactivity', async () => {
      const start = Date.now();
      const guest = auth.ensureGuestToken(undefined, start);

      rewardService.grantBossKillRewardsBatch(
        [{ id: 'p_1', guestTokenHash: guest.guestTokenHash }],
        { bossTokens: 50, seasonXp: 200 },
        SEASON_CONFIG.id,
        start
      );

      const reg = await auth.register({
        username: 'LateClaimer',
        password: 'password123',
        nowMs: start + GUEST_TTL_MS + 5000,
      });

      expect(() =>
        auth.claimGuestProgress(
          reg.profile.id,
          guest.guestToken,
          SEASON_CONFIG.id,
          start + GUEST_TTL_MS + 5000
        )
      ).toThrow('Gast-Fortschritt ist nach 7 Tagen Inaktivität abgelaufen.');
    });
  });

  describe('3. Cosmetics Catalog, Shop & Run Boosts', () => {
    let repo: InMemoryStorageRepository;
    let auth: AuthService;
    let shop: ShopService;
    let userId: string;

    beforeEach(async () => {
      repo = new InMemoryStorageRepository();
      auth = new AuthService(repo);
      shop = new ShopService(repo);

      const reg = await auth.register({
        username: 'ShopTester',
        password: 'password123',
      });
      userId = reg.profile.id;
    });

    it('validateCosmeticsCatalog rejects any BOOST with PREMIUM_GEMS price', () => {
      const illegalOffers: ShopOfferDefinition[] = [
        {
          offerId: 'illegal_boost',
          itemId: 'boost_xp_magnet',
          name: 'Illegal Boost',
          description: 'P2W',
          category: 'BOOST',
          costCurrency: 'PREMIUM_GEMS',
          costAmount: 100,
        },
      ];

      expect(() => validateCosmeticsCatalog(illegalOffers, BATTLE_PASS_TIERS)).toThrow(
        /Pay-to-win violation/
      );
    });

    it('fails purchase when user has insufficient balance', () => {
      expect(() => shop.buyItem(userId, 'offer_skin_plasma_vortex')).toThrow(
        'Nicht genügend Boss-Tokens vorhanden.'
      );
    });

    it('buys skins, trails, and boosts with appropriate currency', () => {
      // Top up tokens and gems directly
      const acc = repo.getAccountById(userId)!;
      acc.bossTokens = 100;
      acc.premiumGems = 500;
      repo.updateAccount(acc);

      // Buy skin for tokens
      const p1 = shop.buyItem(userId, 'offer_skin_plasma_vortex');
      expect(p1.bossTokens).toBe(75);
      expect(p1.ownedCosmetics).toContain('plasma_vortex');

      // Cannot buy again
      expect(() => shop.buyItem(userId, 'offer_skin_plasma_vortex')).toThrow(
        'Dieser kosmetische Gegenstand befindet sich bereits in deinem Besitz.'
      );

      // Buy skin for gems
      const p2 = shop.buyItem(userId, 'offer_skin_celestial_prime_gems');
      expect(p2.premiumGems).toBe(200);
      expect(p2.ownedCosmetics).toContain('celestial_prime');

      // Buy boost for tokens
      const p3 = shop.buyItem(userId, 'offer_boost_xp_magnet');
      expect(p3.bossTokens).toBe(65);
      expect(p3.activeBoosts).toContain('boost_xp_magnet');

      // Cannot stack duplicate active boost
      expect(() => shop.buyItem(userId, 'offer_boost_xp_magnet')).toThrow(
        'Dieser Boost ist bereits für den nächsten Run aktiv.'
      );
    });

    it('equips owned cosmetics and rejects unowned cosmetics', () => {
      // Default & none are always equippable
      shop.equipCosmetic(userId, 'default');
      shop.equipCosmetic(userId, 'none');

      // Unowned fails
      expect(() => shop.equipCosmetic(userId, 'plasma_vortex')).toThrow(
        'Gegenstand muss vor dem Ausrüsten freigeschaltet oder gekauft werden.'
      );

      // Buy plasma_vortex and equip
      const acc = repo.getAccountById(userId)!;
      acc.bossTokens = 50;
      repo.updateAccount(acc);

      shop.buyItem(userId, 'offer_skin_plasma_vortex');
      const equipped = shop.equipCosmetic(userId, 'plasma_vortex');
      expect(equipped.equippedSkin).toBe('plasma_vortex');
    });

    it('consumes active boosts on run start and applies gameplay effects', () => {
      const acc = repo.getAccountById(userId)!;
      acc.activeBoosts = ['boost_xp_magnet', 'boost_starter_perk'];
      repo.updateAccount(acc);

      const consumed = shop.consumeActiveBoostsForRun(userId);
      expect(consumed).toEqual(['boost_xp_magnet', 'boost_starter_perk']);
      expect(repo.getAccountById(userId)?.activeBoosts).toEqual([]);

      // Start run with boosts in GameWorld
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const player = world.addPlayer({
        name: 'Booster',
        role: 'DD',
        userId,
        activeRunBoosts: consumed,
      });

      // 1. Starter perk boost gave 1 random DD perk at level 1
      expect(player.perkHistory).toHaveLength(1);
      expect(Object.keys(player.activePerks)).toHaveLength(1);

      // 2. XP magnet boost gives +35% magnet radius
      const stats = getPlayerStats(player);
      expect(stats.orbMagnetRadiusMul).toBeGreaterThanOrEqual(1.35);

      // 3. XP magnet boost gives +15% bonus XP
      const xpBefore = player.xp;
      grantXp(player, 100);
      expect(player.xp - xpBefore).toBe(115);
    });
  });

  describe('4. Battle Pass & Season Reset', () => {
    let repo: InMemoryStorageRepository;
    let auth: AuthService;
    let pass: BattlePassService;
    let userId: string;

    beforeEach(async () => {
      repo = new InMemoryStorageRepository();
      auth = new AuthService(repo);
      pass = new BattlePassService(repo);

      const reg = await auth.register({
        username: 'PassTester',
        password: 'password123',
      });
      userId = reg.profile.id;
    });

    it('calculates battle pass tiers based on cumulative season XP', () => {
      expect(getCurrentBattlePassTier(0)).toBe(0);
      expect(getCurrentBattlePassTier(100)).toBe(1);
      expect(getCurrentBattlePassTier(249)).toBe(1);
      expect(getCurrentBattlePassTier(250)).toBe(2);
      expect(getCurrentBattlePassTier(3300)).toBe(10);
    });

    it('claims Free track rewards at reached tiers and rejects unreached tiers', () => {
      pass.addSeasonXp(userId, 100); // Reached Tier 1

      // Tier 1 Free reward: 5 Boss-Tokens
      const claim1 = pass.claimTierReward(userId, 1, 'FREE');
      expect(claim1.profile.bossTokens).toBe(5);
      expect(claim1.seasonProgress.claimedPassTiers).toContain('1:FREE');

      // Cannot claim again
      expect(() => pass.claimTierReward(userId, 1, 'FREE')).toThrow(
        'Die Belohnung für Stufe 1 (FREE) wurde bereits eingelöst.'
      );

      // Cannot claim unreached tier 2
      expect(() => pass.claimTierReward(userId, 2, 'FREE')).toThrow(
        'Stufe 2 wurde noch nicht erreicht'
      );
    });

    it('requires premium pass upgrade to claim Premium track rewards', () => {
      pass.addSeasonXp(userId, 250); // Reached Tier 2

      // Premium track without pass fails
      expect(() => pass.claimTierReward(userId, 1, 'PREMIUM')).toThrow(
        'Für diesen Belohnungs-Zweig wird der Premium Battle Pass benötigt.'
      );

      // Give gems and upgrade
      const acc = repo.getAccountById(userId)!;
      acc.premiumGems = 600;
      repo.updateAccount(acc);

      const upRes = pass.upgradeToPremiumPass(userId);
      expect(upRes.profile.premiumGems).toBe(100);
      expect(upRes.seasonProgress.hasPremiumPass).toBe(true);

      // Claim Tier 1 Premium reward: 50 gems
      const claim1 = pass.claimTierReward(userId, 1, 'PREMIUM');
      expect(claim1.profile.premiumGems).toBe(150);

      // Claim Tier 2 Premium reward: cyber_hex skin
      const claim2 = pass.claimTierReward(userId, 2, 'PREMIUM');
      expect(claim2.profile.ownedCosmetics).toContain('cyber_hex');
    });

    it('season reset clears seasonXp, pass, and claimed tiers while keeping owned cosmetics', () => {
      pass.addSeasonXp(userId, 1000);
      const acc = repo.getAccountById(userId)!;
      acc.premiumGems = 500;
      repo.updateAccount(acc);

      pass.upgradeToPremiumPass(userId);
      pass.claimTierReward(userId, 1, 'FREE');
      pass.claimTierReward(userId, 2, 'PREMIUM'); // grants cyber_hex

      // Switch to season 2
      pass.setSeasonConfig({
        id: 'season_2',
        name: 'Saison 2: Neon Abyss',
        startsAt: Date.UTC(2027, 0, 1),
        endsAt: Date.UTC(2028, 0, 1),
        premiumPassGemCost: 500,
      });

      const sp2 = pass.getSeasonProgress(userId, 'season_2');
      expect(sp2.seasonXp).toBe(0);
      expect(sp2.hasPremiumPass).toBe(false);
      expect(sp2.claimedPassTiers).toEqual([]);

      // Cosmetics preserved
      const refreshedAcc = repo.getAccountById(userId)!;
      expect(refreshedAcc.ownedCosmetics).toContain('cyber_hex');
    });
  });

  describe('5. SQLite Persistence & Concurrency Integration', () => {
    let sqliteRepo: SqliteStorageRepository;
    let auth: AuthService;
    let shop: ShopService;
    let rewardService: RewardService;

    beforeEach(() => {
      sqliteRepo = new SqliteStorageRepository(':memory:');
      auth = new AuthService(sqliteRepo);
      shop = new ShopService(sqliteRepo);
      rewardService = new RewardService(sqliteRepo);
    });

    afterEach(() => {
      sqliteRepo.close();
    });

    it('persists accounts, sessions, and guest progress in SQLite with transactions', async () => {
      const reg = await auth.register({
        username: 'SqlitePlayer',
        password: 'password123',
      });

      const found = sqliteRepo.getAccountByUsername('sqliteplayer');
      expect(found).not.toBeNull();
      expect(found?.username).toBe('SqlitePlayer');

      const verified = auth.verifySession(reg.sessionToken);
      expect(verified?.id).toBe(reg.profile.id);
    });

    it('executes batch boss kill rewards for accounts and guests in single transaction', async () => {
      const reg1 = await auth.register({ username: 'PlayerA', password: 'password123' });
      const reg2 = await auth.register({ username: 'PlayerB', password: 'password123' });
      const guest = auth.ensureGuestToken();

      rewardService.grantBossKillRewardsBatch(
        [
          { id: 'p1', userId: reg1.profile.id },
          { id: 'p2', userId: reg2.profile.id },
          { id: 'p3', guestTokenHash: guest.guestTokenHash },
          { id: 'bot1', isBot: true },
        ],
        { bossTokens: 20, seasonXp: 120 }
      );

      const accA = sqliteRepo.getAccountById(reg1.profile.id)!;
      const accB = sqliteRepo.getAccountById(reg2.profile.id)!;
      const guestProg = sqliteRepo.getGuestProgress(guest.guestTokenHash)!;

      expect(accA.bossTokens).toBe(20);
      expect(accA.totalBossKills).toBe(1);
      expect(accB.bossTokens).toBe(20);
      expect(guestProg.bossTokens).toBe(20);
      expect(guestProg.seasonXp).toBe(120);
    });

    it('prevents double-spending and negative balances on multiple purchase attempts', async () => {
      const reg = await auth.register({ username: 'BalanceTester', password: 'password123' });
      const acc = sqliteRepo.getAccountById(reg.profile.id)!;
      acc.bossTokens = 40; // Exactly enough for 1 cyber_hex skin (cost 40)
      sqliteRepo.updateAccount(acc);

      let successCount = 0;
      let failCount = 0;

      for (let i = 0; i < 2; i++) {
        try {
          shop.buyItem(reg.profile.id, 'offer_skin_cyber_hex');
          successCount++;
        } catch {
          failCount++;
        }
      }

      expect(successCount).toBe(1);
      expect(failCount).toBe(1);

      const finalAcc = sqliteRepo.getAccountById(reg.profile.id)!;
      expect(finalAcc.bossTokens).toBe(0);
      expect(finalAcc.bossTokens).toBeGreaterThanOrEqual(0);
    });
  });

  describe('6. HTTP API & Dev-Payments Guard', () => {
    let serverApp: ReturnType<typeof createGameServer>;
    let testPort: number;
    let baseUrl: string;

    beforeEach(async () => {
      authRateLimiter.reset();
      testPort = 30000 + Math.floor(Math.random() * 20000);
      baseUrl = `http://127.0.0.1:${testPort}`;
      serverApp = createGameServer({ port: testPort });
      await serverApp.listen();
    });

    afterEach(async () => {
      await serverApp.close();
    });

    it('returns 404 for dev-topup when NODE_ENV is production or ENABLE_DEV_PAYMENTS is not 1', async () => {
      const origEnv = process.env.NODE_ENV;
      const origDevPay = process.env.ENABLE_DEV_PAYMENTS;

      try {
        process.env.NODE_ENV = 'production';
        process.env.ENABLE_DEV_PAYMENTS = '1';

        const res1 = await fetch(`${baseUrl}/api/payments/dev-topup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: 'u_123', gemsAmount: 100 }),
        });
        expect(res1.status).toBe(404);

        process.env.NODE_ENV = 'development';
        delete process.env.ENABLE_DEV_PAYMENTS;

        const res2 = await fetch(`${baseUrl}/api/payments/dev-topup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: 'u_123', gemsAmount: 100 }),
        });
        expect(res2.status).toBe(404);
      } finally {
        process.env.NODE_ENV = origEnv;
        if (origDevPay !== undefined) {
          process.env.ENABLE_DEV_PAYMENTS = origDevPay;
        } else {
          delete process.env.ENABLE_DEV_PAYMENTS;
        }
      }
    });

    it('dev-topup works and is idempotent when ENABLE_DEV_PAYMENTS=1 in dev', async () => {
      const origEnv = process.env.NODE_ENV;
      const origDevPay = process.env.ENABLE_DEV_PAYMENTS;

      try {
        process.env.NODE_ENV = 'development';
        process.env.ENABLE_DEV_PAYMENTS = '1';

        // 1. Register a user via API
        const regRes = await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'HttpUser', password: 'password123' }),
        });
        const regData = (await regRes.json()) as any;
        expect(regData.success).toBe(true);
        const userId = regData.profile.id;

        // 2. Top-up gems
        const eventId = 'evt_test_123';
        const topup1 = await fetch(`${baseUrl}/api/payments/dev-topup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, gemsAmount: 250, eventId }),
        });
        const d1 = (await topup1.json()) as any;
        expect(d1.success).toBe(true);
        expect(d1.profile.premiumGems).toBe(250);
        expect(d1.duplicate).toBe(false);

        // 3. Duplicate top-up event should be idempotent
        const topup2 = await fetch(`${baseUrl}/api/payments/dev-topup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, gemsAmount: 250, eventId }),
        });
        const d2 = (await topup2.json()) as any;
        expect(d2.duplicate).toBe(true);
        expect(d2.profile.premiumGems).toBe(250);
      } finally {
        process.env.NODE_ENV = origEnv;
        if (origDevPay !== undefined) {
          process.env.ENABLE_DEV_PAYMENTS = origDevPay;
        } else {
          delete process.env.ENABLE_DEV_PAYMENTS;
        }
      }
    });

    it('end-to-end WebSocket join issues guestToken and persists progress', async () => {
      const ws = new WebSocket(`ws://127.0.0.1:${testPort}`);
      await new Promise<void>((resolve) => ws.once('open', resolve));

      const welcomePromise = new Promise<any>((resolve) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'welcome') resolve(msg);
        });
      });

      ws.send(JSON.stringify({ type: 'join', name: 'WsGuest', role: 'DD' }));
      const welcome = await welcomePromise;

      expect(welcome.playerId).toBeDefined();
      expect(welcome.guestToken).toBeDefined();
      expect(welcome.guestToken).toHaveLength(64);

      ws.close();
    });

    it('prevents rate-limit bypass via spoofed X-Forwarded-For unless behind a configured trusted proxy', async () => {
      // 1. Without trusted proxy (default), rotating X-Forwarded-For still hits the 5/min IP limit
      for (let i = 0; i < 5; i++) {
        const res = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': `203.0.113.${i + 1}`,
          },
          body: JSON.stringify({ username: 'NonExistent', password: 'password123' }),
        });
        expect(res.status).toBe(400);
      }

      const blockedRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.99',
        },
        body: JSON.stringify({ username: 'NonExistent', password: 'password123' }),
      });
      expect(blockedRes.status).toBe(429);

      // 2. Unit checks for getClientIp with untrusted vs trusted proxies
      const mockReq = (remoteAddress: string, xff?: string) =>
        ({
          headers: xff !== undefined ? { 'x-forwarded-for': xff } : {},
          socket: { remoteAddress },
        }) as unknown as http.IncomingMessage;

      // Untrusted by default
      expect(getClientIp(mockReq('198.51.100.7', '203.0.113.5'))).toBe('198.51.100.7');
      // Untrusted when remoteAddress does not match configured proxy IP
      expect(
        getClientIp(mockReq('198.51.100.7', '203.0.113.5'), ['10.0.0.1'])
      ).toBe('198.51.100.7');
      // Trusted when remoteAddress matches configured proxy IP (and ignores spoofed leftmost hop)
      expect(
        getClientIp(
          mockReq('::ffff:127.0.0.1', '1.2.3.4, 203.0.113.42'),
          ['127.0.0.1']
        )
      ).toBe('203.0.113.42');
    });

    it('enforces Origin check (CSWSH protection) on WebSocket handshakes', async () => {
      // 1. Foreign origin is rejected with 403
      const blockedWs = new WebSocket(`ws://127.0.0.1:${testPort}`, {
        headers: { Origin: 'https://evil.example.com' },
      });
      const statusCode = await new Promise<number>((resolve) => {
        blockedWs.on('unexpected-response', (_req, res) => {
          resolve(res.statusCode ?? 0);
        });
        blockedWs.on('error', () => {});
      });
      expect(statusCode).toBe(403);

      // 2. Same-origin is accepted
      const allowedWs = new WebSocket(`ws://127.0.0.1:${testPort}`, {
        headers: { Origin: `http://127.0.0.1:${testPort}` },
      });
      await new Promise<void>((resolve) => allowedWs.once('open', resolve));
      allowedWs.close();

      // 3. Unit checks for isWsOriginAllowed (including missing Origin in production)
      const origEnv = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = 'production';
        expect(
          isWsOriginAllowed({
            headers: { host: 'game.example.com' },
          } as unknown as http.IncomingMessage)
        ).toBe(false);
        expect(
          isWsOriginAllowed({
            headers: {
              host: 'game.example.com',
              origin: 'https://game.example.com',
            },
          } as unknown as http.IncomingMessage)
        ).toBe(true);
        expect(
          isWsOriginAllowed({
            headers: {
              host: 'game.example.com',
              origin: 'null',
            },
          } as unknown as http.IncomingMessage)
        ).toBe(false);
      } finally {
        process.env.NODE_ENV = origEnv;
      }
    });

    it('enforces maxPayload limit and per-IP connection limit on WebSocket', async () => {
      // 1. Open up to WS_MAX_CONNECTIONS_PER_IP connections
      const sockets: WebSocket[] = [];
      for (let i = 0; i < WS_MAX_CONNECTIONS_PER_IP; i++) {
        const ws = new WebSocket(`ws://127.0.0.1:${testPort}`);
        await new Promise<void>((resolve) => ws.once('open', resolve));
        sockets.push(ws);
      }

      // 2. Next connection from same IP is rejected with 429
      const extraWs = new WebSocket(`ws://127.0.0.1:${testPort}`);
      const statusCode = await new Promise<number>((resolve) => {
        extraWs.on('unexpected-response', (_req, res) => {
          resolve(res.statusCode ?? 0);
        });
        extraWs.on('error', () => {});
      });
      expect(statusCode).toBe(429);

      // 3. Oversized payload (> WS_MAX_PAYLOAD_BYTES) closes connection with 1009
      const firstWs = sockets[0];
      const closeCodePromise = new Promise<number>((resolve) => {
        firstWs.once('close', (code) => resolve(code));
      });
      firstWs.send('x'.repeat(WS_MAX_PAYLOAD_BYTES + 512));
      const closeCode = await closeCodePromise;
      expect(closeCode).toBe(1009);

      for (const s of sockets.slice(1)) {
        s.close();
      }
    });

    it('rate-limits join, ping, and choose_perk and prevents join-spam from creating rooms/bots or consuming extra boosts', async () => {
      // Create user with an active boost
      const reg = await serverApp.authService.register({
        username: 'JoinSpamUser',
        password: 'password123',
      });
      const userId = reg.profile.id;
      const acc = serverApp.storageRepo.getAccountById(userId)!;
      acc.bossTokens = 100;
      serverApp.storageRepo.updateAccount(acc);
      serverApp.shopService.buyItem(userId, 'offer_boost_xp_magnet');

      const ws = new WebSocket(`ws://127.0.0.1:${testPort}`, {
        headers: {
          Cookie: `ta_session=${encodeURIComponent(reg.sessionToken)}`,
        },
      });
      await new Promise<void>((resolve) => ws.once('open', resolve));

      const messages: any[] = [];
      ws.on('message', (data) => {
        messages.push(JSON.parse(data.toString()));
      });

      // 1. Send first join, then re-equip boost and spam join 5 more times
      ws.send(JSON.stringify({ type: 'join', name: 'Spammer', role: 'DD' }));
      await new Promise((r) => setTimeout(r, 30));

      // Buy another boost while connected and try to consume it via join-spam
      serverApp.shopService.buyItem(userId, 'offer_boost_starter_perk');
      for (let i = 0; i < 5; i++) {
        ws.send(JSON.stringify({ type: 'join', name: 'Spammer', role: 'DD' }));
      }

      // 2. Spam ping beyond WS_MAX_PINGS_PER_SEC
      for (let i = 0; i < WS_MAX_PINGS_PER_SEC + 3; i++) {
        ws.send(JSON.stringify({ type: 'ping', t: i }));
      }

      // 3. Spam choose_perk beyond WS_MAX_CHOOSE_PERK_PER_SEC
      for (let i = 0; i < WS_MAX_CHOOSE_PERK_PER_SEC + 3; i++) {
        ws.send(JSON.stringify({ type: 'choose_perk', perkId: 'dd_crit' }));
      }

      await new Promise((r) => setTimeout(r, 50));

      const welcomes = messages.filter((m) => m.type === 'welcome');
      const pongs = messages.filter((m) => m.type === 'pong');
      const rateLimitErrors = messages.filter(
        (m) => m.type === 'error' && m.code === 'RATE_LIMITED'
      );

      expect(welcomes).toHaveLength(1);
      expect(pongs).toHaveLength(WS_MAX_PINGS_PER_SEC);
      expect(rateLimitErrors.length).toBeGreaterThanOrEqual(5 + 3 + 3);

      // Only 1 room created and the second boost was NOT consumed by join-spam
      expect(serverApp.roomManager.rooms.size).toBe(1);
      const updatedAcc = serverApp.storageRepo.getAccountById(userId)!;
      expect(updatedAcc.activeBoosts).toEqual(['boost_starter_perk']);

      ws.close();
    });
  });
});
