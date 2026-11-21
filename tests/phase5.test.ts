import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  SESSION_TTL_MS,
} from '../src/server/services/authService.js';
import type { AuthEmailPayload } from '../src/server/services/emailService.js';
import { BattlePassService } from '../src/server/services/battlePassService.js';
import {
  GUEST_TTL_MS,
  GuestProgressService,
} from '../src/server/services/guestProgressService.js';
import { GUEST_COOKIE_NAME } from '../src/server/http/cookies.js';
import { getClientIp } from '../src/server/http/clientIp.js';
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

const TEST_AUTH_ORIGIN = 'http://localhost:5173';

function toCookieHeader(setCookies: string[]): string {
  return setCookies
    .map((entry) => entry.split(';')[0]?.trim() ?? '')
    .filter((pair) => pair.length > 0 && !pair.endsWith('='))
    .join('; ');
}

async function callAuthEndpoint(
  auth: AuthService,
  path: string,
  options: {
    method?: string;
    body?: Record<string, unknown>;
    cookie?: string;
  } = {}
): Promise<{
  status: number;
  data: any;
  setCookies: string[];
  cookieHeader: string;
}> {
  const method = options.method ?? 'POST';
  const headers: Record<string, string> = {
    Origin: TEST_AUTH_ORIGIN,
  };
  if (options.cookie) {
    headers.Cookie = options.cookie;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await auth.handleWebAuthRequest(
    new Request(`${TEST_AUTH_ORIGIN}${path}`, {
      method,
      headers,
      body:
        options.body !== undefined ? JSON.stringify(options.body) : undefined,
    })
  );
  const setCookies = res.headers.getSetCookie();
  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return {
    status: res.status,
    data,
    setCookies,
    cookieHeader: toCookieHeader(setCookies),
  };
}

async function registerTestUser(
  auth: AuthService,
  params: { email: string; username: string; password: string }
) {
  const res = await callAuthEndpoint(auth, '/api/auth/sign-up/email', {
    body: {
      email: params.email,
      username: params.username,
      name: params.username,
      password: params.password,
    },
  });
  expect(res.status).toBe(200);
  const session = await auth.getSessionFromCookieHeader(res.cookieHeader);
  expect(session).not.toBeNull();
  return {
    profile: session!.profile,
    authUser: session!.authUser,
    sessionToken: session!.sessionToken,
    cookieHeader: res.cookieHeader,
  };
}

describe('Phase 5: Meta-Progression, Dual-Currency, Shop & Battle Pass', () => {
  describe('1. Auth & Sessions (InMemoryStorageRepository + Better Auth)', () => {
    let repo: InMemoryStorageRepository;
    let auth: AuthService;
    let sentEmails: AuthEmailPayload[];

    beforeEach(async () => {
      repo = new InMemoryStorageRepository();
      sentEmails = [];
      auth = new AuthService(repo, {
        emailSender: async (payload) => {
          sentEmails.push(payload);
        },
      });
      await auth.init();
    });

    afterEach(async () => {
      vi.useRealTimers();
      await auth.close();
    });

    it('registers a new user with email + username, provisions game account, and creates session', async () => {
      const res = await registerTestUser(auth, {
        email: 'hero01@example.com',
        username: 'Hero_01',
        password: 'securePassword123',
      });

      expect(res.profile.username).toBe('Hero_01');
      expect(res.authUser.email).toBe('hero01@example.com');
      expect(res.authUser.emailVerified).toBe(false);
      expect(res.profile.bossTokens).toBe(0);
      expect(res.profile.premiumGems).toBe(0);
      expect(res.profile.ownedCosmetics).toContain('default');
      expect(res.profile.ownedCosmetics).toContain('none');
      expect(res.sessionToken).toBeDefined();
      expect(res.cookieHeader).toContain('better-auth.session_token=');

      const verified = await auth.getSessionFromCookieHeader(res.cookieHeader);
      expect(verified).not.toBeNull();
      expect(verified?.profile.username).toBe('Hero_01');
      expect(verified?.authUser.email).toBe('hero01@example.com');
    });

    it('rejects duplicate usernames case-insensitively and duplicate emails', async () => {
      await registerTestUser(auth, {
        email: 'one@example.com',
        username: 'PlayerOne',
        password: 'password123',
      });

      const dupLower = await callAuthEndpoint(auth, '/api/auth/sign-up/email', {
        body: {
          email: 'two@example.com',
          username: 'playerone',
          name: 'playerone',
          password: 'password456',
        },
      });
      expect(dupLower.status).toBeGreaterThanOrEqual(400);
      expect(dupLower.data?.code).toContain('USERNAME');

      const dupUpper = await callAuthEndpoint(auth, '/api/auth/sign-up/email', {
        body: {
          email: 'three@example.com',
          username: 'PLAYERONE',
          name: 'PLAYERONE',
          password: 'password789',
        },
      });
      expect(dupUpper.status).toBeGreaterThanOrEqual(400);
      expect(dupUpper.data?.code).toContain('USERNAME');

      const dupEmail = await callAuthEndpoint(auth, '/api/auth/sign-up/email', {
        body: {
          email: 'one@example.com',
          username: 'PlayerTwo',
          name: 'PlayerTwo',
          password: 'password789',
        },
      });
      expect(dupEmail.status).toBeGreaterThanOrEqual(400);
      expect(dupEmail.data?.code).toContain('USER_ALREADY_EXISTS');
    });

    it('rejects invalid emails, usernames, and weak passwords', async () => {
      const badEmail = await callAuthEndpoint(auth, '/api/auth/sign-up/email', {
        body: {
          email: 'not-an-email',
          username: 'validUser',
          name: 'validUser',
          password: 'password123',
        },
      });
      expect(badEmail.status).toBe(400);

      const shortUser = await callAuthEndpoint(auth, '/api/auth/sign-up/email', {
        body: {
          email: 'short@example.com',
          username: 'no',
          name: 'no',
          password: 'password123',
        },
      });
      expect(shortUser.status).toBeGreaterThanOrEqual(400);

      const spaceUser = await callAuthEndpoint(auth, '/api/auth/sign-up/email', {
        body: {
          email: 'space@example.com',
          username: 'invalid name!',
          name: 'invalid name!',
          password: 'password123',
        },
      });
      expect(spaceUser.status).toBeGreaterThanOrEqual(400);

      const weakPass = await callAuthEndpoint(auth, '/api/auth/sign-up/email', {
        body: {
          email: 'weak@example.com',
          username: 'validUser',
          name: 'validUser',
          password: 'short',
        },
      });
      expect(weakPass.status).toBe(400);
    });

    it('logs in via username OR email and rejects invalid credentials', async () => {
      await registerTestUser(auth, {
        email: 'pilot@example.com',
        username: 'testUser',
        password: 'validPassword123',
      });

      const byUsername = await callAuthEndpoint(
        auth,
        '/api/auth/sign-in/username',
        {
          body: { username: 'testUser', password: 'validPassword123' },
        }
      );
      expect(byUsername.status).toBe(200);
      const byUsernameSession = await auth.getSessionFromCookieHeader(
        byUsername.cookieHeader
      );
      expect(byUsernameSession?.profile.username).toBe('testUser');
      expect(byUsernameSession?.sessionToken).toBeDefined();

      const byUsernameUpper = await callAuthEndpoint(
        auth,
        '/api/auth/sign-in/username',
        {
          body: { username: 'TESTUSER', password: 'validPassword123' },
        }
      );
      expect(byUsernameUpper.status).toBe(200);
      const byUsernameUpperSession = await auth.getSessionFromCookieHeader(
        byUsernameUpper.cookieHeader
      );
      expect(byUsernameUpperSession?.profile.username).toBe('testUser');

      const byEmail = await callAuthEndpoint(auth, '/api/auth/sign-in/email', {
        body: { email: 'pilot@example.com', password: 'validPassword123' },
      });
      expect(byEmail.status).toBe(200);
      const byEmailSession = await auth.getSessionFromCookieHeader(
        byEmail.cookieHeader
      );
      expect(byEmailSession?.profile.username).toBe('testUser');

      const wrongPass = await callAuthEndpoint(
        auth,
        '/api/auth/sign-in/username',
        {
          body: { username: 'testUser', password: 'wrongPassword!' },
        }
      );
      expect(wrongPass.status).toBe(401);

      const unknownUser = await callAuthEndpoint(
        auth,
        '/api/auth/sign-in/username',
        {
          body: { username: 'nonExistent', password: 'validPassword123' },
        }
      );
      expect(unknownUser.status).toBe(401);
    });

    it('sends email verification on signup and marks account verified via token', async () => {
      const reg = await registerTestUser(auth, {
        email: 'verify@example.com',
        username: 'VerifyPilot',
        password: 'validPassword123',
      });

      const verifyMail = sentEmails.find((e) => e.kind === 'verification');
      expect(verifyMail?.to).toBe('verify@example.com');
      expect(verifyMail?.url).toBeDefined();

      const token = new URL(verifyMail!.url!).searchParams.get('token')!;
      const verifyRes = await callAuthEndpoint(
        auth,
        `/api/auth/verify-email?token=${encodeURIComponent(token)}`,
        { method: 'GET' }
      );
      expect(verifyRes.status).toBe(200);

      const session = await auth.getSessionFromCookieHeader(reg.cookieHeader);
      expect(session?.authUser.emailVerified).toBe(true);
    });

    it('supports password reset email flow, revokes old sessions, and allows login with new password', async () => {
      const reg = await registerTestUser(auth, {
        email: 'reset@example.com',
        username: 'ResetPilot',
        password: 'oldPassword123',
      });

      expect(await auth.getSessionFromCookieHeader(reg.cookieHeader)).not.toBeNull();

      const reqResetRes = await callAuthEndpoint(
        auth,
        '/api/auth/request-password-reset',
        {
          body: {
            email: 'reset@example.com',
            redirectTo: 'http://localhost:5173/',
          },
        }
      );
      expect(reqResetRes.status).toBe(200);

      const resetMail = sentEmails.find((e) => e.kind === 'reset-password');
      expect(resetMail?.to).toBe('reset@example.com');
      expect(resetMail?.url).toBeDefined();

      const resetToken = new URL(resetMail!.url!).pathname.split('/').pop()!;
      const resetRes = await callAuthEndpoint(auth, '/api/auth/reset-password', {
        body: {
          token: resetToken,
          newPassword: 'newSecurePassword456',
        },
      });
      expect(resetRes.status).toBe(200);

      // Old session revoked on password reset
      expect(await auth.getSessionFromCookieHeader(reg.cookieHeader)).toBeNull();

      const oldPassLogin = await callAuthEndpoint(
        auth,
        '/api/auth/sign-in/username',
        {
          body: { username: 'ResetPilot', password: 'oldPassword123' },
        }
      );
      expect(oldPassLogin.status).toBe(401);

      const newPassLogin = await callAuthEndpoint(
        auth,
        '/api/auth/sign-in/username',
        {
          body: { username: 'ResetPilot', password: 'newSecurePassword456' },
        }
      );
      expect(newPassLogin.status).toBe(200);
      const loggedIn = await auth.getSessionFromCookieHeader(
        newPassLogin.cookieHeader
      );
      expect(loggedIn?.profile.username).toBe('ResetPilot');
    });

    it('auto-provisions unique valid game accounts for OAuth users without usernames', async () => {
      const a1 = await auth.ensureGameAccountForAuthUser({
        id: 'oauth_1',
        email: 'discord1@example.com',
        name: 'Cool Pilot 🚀',
        emailVerified: true,
        username: null,
        displayUsername: null,
      });
      expect(a1.username).toBe('Cool_Pilot');

      const a2 = await auth.ensureGameAccountForAuthUser({
        id: 'oauth_2',
        email: 'discord2@example.com',
        name: 'Cool Pilot 🚀',
        emailVerified: true,
        username: null,
        displayUsername: null,
      });
      expect(a2.username).toBe('Cool_Pilot_2');

      const a3 = await auth.ensureGameAccountForAuthUser({
        id: 'oauth_3',
        email: 'x@example.com',
        name: 'Bo',
        emailVerified: true,
        username: null,
        displayUsername: null,
      });
      expect(a3.username).toMatch(/^[a-zA-Z0-9_]{3,16}$/);
    });

    it('expires sessions after 30 days', async () => {
      vi.useFakeTimers();
      const start = new Date('2026-11-01T12:00:00Z');
      vi.setSystemTime(start);

      const res = await registerTestUser(auth, {
        email: 'session@example.com',
        username: 'sessionUser',
        password: 'password123',
      });

      vi.setSystemTime(start.getTime() + 1000);
      expect(await auth.getSessionFromCookieHeader(res.cookieHeader)).not.toBeNull();

      vi.setSystemTime(start.getTime() + SESSION_TTL_MS + 1000);
      expect(await auth.getSessionFromCookieHeader(res.cookieHeader)).toBeNull();
    });

    it('logs out and revokes session', async () => {
      const res = await registerTestUser(auth, {
        email: 'logout@example.com',
        username: 'logoutUser',
        password: 'password123',
      });
      expect(await auth.getSessionFromCookieHeader(res.cookieHeader)).not.toBeNull();

      const signOutRes = await callAuthEndpoint(auth, '/api/auth/sign-out', {
        body: {},
        cookie: res.cookieHeader,
      });
      expect(signOutRes.status).toBe(200);
      expect(await auth.getSessionFromCookieHeader(res.cookieHeader)).toBeNull();
    });
  });

  describe('2. Guest Progress & Claim', () => {
    let repo: InMemoryStorageRepository;
    let auth: AuthService;
    let guestProgress: GuestProgressService;
    let rewardService: RewardService;

    beforeEach(async () => {
      repo = new InMemoryStorageRepository();
      auth = new AuthService(repo);
      await auth.init();
      guestProgress = new GuestProgressService(repo);
      rewardService = new RewardService(repo);
    });

    afterEach(async () => {
      await auth.close();
    });

    it('issues a random 32-byte guest token and stores server-side balance', async () => {
      const guest = await guestProgress.ensureGuestToken();
      expect(guest.guestToken).toHaveLength(64);
      expect(guest.progress.bossTokens).toBe(0);
      expect(guest.progress.seasonXp).toBe(0);
    });

    it('guest earns boss kill rewards and claims them on registration (single claim only)', async () => {
      const guest = await guestProgress.ensureGuestToken();
      await rewardService.grantBossKillRewardsBatch(
        [{ id: 'p_1', guestTokenHash: guest.guestTokenHash }],
        { bossTokens: 25, seasonXp: 150 }
      );

      const statusBefore = await guestProgress.getGuestStatus(guest.guestToken);
      expect(statusBefore?.bossTokens).toBe(25);
      expect(statusBefore?.seasonXp).toBe(150);
      expect(statusBefore?.claimed).toBe(false);

      const reg = await registerTestUser(auth, {
        email: 'exguest@example.com',
        username: 'ExGuestUser',
        password: 'password123',
      });
      const claimRes = await guestProgress.claimGuestProgress(
        reg.profile.id,
        guest.guestToken
      );

      expect(claimRes.profile.bossTokens).toBe(25);
      expect(claimRes.seasonProgress.seasonXp).toBe(150);
      expect(claimRes.bossTokens).toBe(25);
      expect(claimRes.seasonXp).toBe(150);

      // Second claim attempt must fail
      await expect(
        guestProgress.claimGuestProgress(reg.profile.id, guest.guestToken)
      ).rejects.toThrow('Guest progress has already been claimed.');
    });

    it('rejects claim if guest progress has expired after 7 days of inactivity', async () => {
      const start = Date.now();
      const guest = await guestProgress.ensureGuestToken(undefined, start);

      await rewardService.grantBossKillRewardsBatch(
        [{ id: 'p_1', guestTokenHash: guest.guestTokenHash }],
        { bossTokens: 50, seasonXp: 200 },
        SEASON_CONFIG.id,
        start
      );

      const reg = await registerTestUser(auth, {
        email: 'late@example.com',
        username: 'LateClaimer',
        password: 'password123',
      });

      await expect(
        guestProgress.claimGuestProgress(
          reg.profile.id,
          guest.guestToken,
          SEASON_CONFIG.id,
          start + GUEST_TTL_MS + 5000
        )
      ).rejects.toThrow('Guest progress expired after 7 days of inactivity.');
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
      await auth.init();
      shop = new ShopService(repo);

      const reg = await registerTestUser(auth, {
        email: 'shop@example.com',
        username: 'ShopTester',
        password: 'password123',
      });
      userId = reg.profile.id;
    });

    afterEach(async () => {
      await auth.close();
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

    it('fails purchase when user has insufficient balance', async () => {
      await expect(
        shop.buyItem(userId, 'offer_skin_plasma_vortex')
      ).rejects.toThrow('Insufficient Boss Tokens.');
    });

    it('buys skins, trails, and boosts with appropriate currency', async () => {
      // Top up tokens and gems directly
      const acc = (await repo.getAccountById(userId))!;
      acc.bossTokens = 100;
      acc.premiumGems = 500;
      await repo.updateAccount(acc);

      // Buy skin for tokens
      const p1 = await shop.buyItem(userId, 'offer_skin_plasma_vortex');
      expect(p1.bossTokens).toBe(75);
      expect(p1.ownedCosmetics).toContain('plasma_vortex');

      // Cannot buy again
      await expect(
        shop.buyItem(userId, 'offer_skin_plasma_vortex')
      ).rejects.toThrow('You already own this cosmetic item.');

      // Buy skin for gems
      const p2 = await shop.buyItem(userId, 'offer_skin_celestial_prime_gems');
      expect(p2.premiumGems).toBe(200);
      expect(p2.ownedCosmetics).toContain('celestial_prime');

      // Buy boost for tokens
      const p3 = await shop.buyItem(userId, 'offer_boost_xp_magnet');
      expect(p3.bossTokens).toBe(65);
      expect(p3.activeBoosts).toContain('boost_xp_magnet');

      // Cannot stack duplicate active boost
      await expect(
        shop.buyItem(userId, 'offer_boost_xp_magnet')
      ).rejects.toThrow('This boost is already active for the next run.');
    });

    it('equips owned cosmetics and rejects unowned cosmetics', async () => {
      // Default & none are always equippable
      await shop.equipCosmetic(userId, 'default');
      await shop.equipCosmetic(userId, 'none');

      // Unowned fails
      await expect(shop.equipCosmetic(userId, 'plasma_vortex')).rejects.toThrow(
        'Item must be unlocked or purchased before equipping.'
      );

      // Buy plasma_vortex and equip
      const acc = (await repo.getAccountById(userId))!;
      acc.bossTokens = 50;
      await repo.updateAccount(acc);

      await shop.buyItem(userId, 'offer_skin_plasma_vortex');
      const equipped = await shop.equipCosmetic(userId, 'plasma_vortex');
      expect(equipped.equippedSkin).toBe('plasma_vortex');
    });

    it('consumes active boosts on run start and applies gameplay effects', async () => {
      const acc = (await repo.getAccountById(userId))!;
      acc.activeBoosts = ['boost_xp_magnet', 'boost_starter_perk'];
      await repo.updateAccount(acc);

      const consumed = await shop.consumeActiveBoostsForRun(userId);
      expect(consumed).toEqual(['boost_xp_magnet', 'boost_starter_perk']);
      expect((await repo.getAccountById(userId))?.activeBoosts).toEqual([]);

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
      await auth.init();
      pass = new BattlePassService(repo);

      const reg = await registerTestUser(auth, {
        email: 'pass@example.com',
        username: 'PassTester',
        password: 'password123',
      });
      userId = reg.profile.id;
    });

    afterEach(async () => {
      await auth.close();
    });

    it('calculates battle pass tiers based on cumulative season XP', () => {
      expect(getCurrentBattlePassTier(0)).toBe(0);
      expect(getCurrentBattlePassTier(100)).toBe(1);
      expect(getCurrentBattlePassTier(249)).toBe(1);
      expect(getCurrentBattlePassTier(250)).toBe(2);
      expect(getCurrentBattlePassTier(3300)).toBe(10);
    });

    it('claims Free track rewards at reached tiers and rejects unreached tiers', async () => {
      await pass.addSeasonXp(userId, 100); // Reached Tier 1

      // Tier 1 Free reward: 5 Boss-Tokens
      const claim1 = await pass.claimTierReward(userId, 1, 'FREE');
      expect(claim1.profile.bossTokens).toBe(5);
      expect(claim1.seasonProgress.claimedPassTiers).toContain('1:FREE');

      // Cannot claim again
      await expect(pass.claimTierReward(userId, 1, 'FREE')).rejects.toThrow(
        'Reward for tier 1 (FREE) has already been claimed.'
      );

      // Cannot claim unreached tier 2
      await expect(pass.claimTierReward(userId, 2, 'FREE')).rejects.toThrow(
        'Tier 2 has not been reached yet'
      );
    });

    it('requires premium pass upgrade to claim Premium track rewards', async () => {
      await pass.addSeasonXp(userId, 250); // Reached Tier 2

      // Premium track without pass fails
      await expect(pass.claimTierReward(userId, 1, 'PREMIUM')).rejects.toThrow(
        'The Premium Battle Pass is required for this reward track.'
      );

      // Give gems and upgrade
      const acc = (await repo.getAccountById(userId))!;
      acc.premiumGems = 600;
      await repo.updateAccount(acc);

      const upRes = await pass.upgradeToPremiumPass(userId);
      expect(upRes.profile.premiumGems).toBe(100);
      expect(upRes.seasonProgress.hasPremiumPass).toBe(true);

      // Claim Tier 1 Premium reward: 50 gems
      const claim1 = await pass.claimTierReward(userId, 1, 'PREMIUM');
      expect(claim1.profile.premiumGems).toBe(150);

      // Claim Tier 2 Premium reward: cyber_hex skin
      const claim2 = await pass.claimTierReward(userId, 2, 'PREMIUM');
      expect(claim2.profile.ownedCosmetics).toContain('cyber_hex');
    });

    it('season reset clears seasonXp, pass, and claimed tiers while keeping owned cosmetics', async () => {
      await pass.addSeasonXp(userId, 1000);
      const acc = (await repo.getAccountById(userId))!;
      acc.premiumGems = 500;
      await repo.updateAccount(acc);

      await pass.upgradeToPremiumPass(userId);
      await pass.claimTierReward(userId, 1, 'FREE');
      await pass.claimTierReward(userId, 2, 'PREMIUM'); // grants cyber_hex

      // Switch to season 2
      pass.setSeasonConfig({
        id: 'season_2',
        name: 'Saison 2: Neon Abyss',
        startsAt: Date.UTC(2027, 0, 1),
        endsAt: Date.UTC(2028, 0, 1),
        premiumPassGemCost: 500,
      });

      const sp2 = await pass.getSeasonProgress(userId, 'season_2');
      expect(sp2.seasonXp).toBe(0);
      expect(sp2.hasPremiumPass).toBe(false);
      expect(sp2.claimedPassTiers).toEqual([]);

      // Cosmetics preserved
      const refreshedAcc = (await repo.getAccountById(userId))!;
      expect(refreshedAcc.ownedCosmetics).toContain('cyber_hex');
    });
  });

  describe('5. SQLite Persistence & Concurrency Integration', () => {
    let sqliteRepo: SqliteStorageRepository;
    let auth: AuthService;
    let guestProgress: GuestProgressService;
    let shop: ShopService;
    let rewardService: RewardService;

    beforeEach(async () => {
      sqliteRepo = new SqliteStorageRepository(':memory:');
      auth = new AuthService(sqliteRepo);
      await auth.init();
      guestProgress = new GuestProgressService(sqliteRepo);
      shop = new ShopService(sqliteRepo);
      rewardService = new RewardService(sqliteRepo);
    });

    afterEach(async () => {
      await auth.close();
      await sqliteRepo.close();
    });

    it('persists Better Auth users/sessions, accounts, and guest progress in SQLite with transactions', async () => {
      const reg = await registerTestUser(auth, {
        email: 'sqlite@example.com',
        username: 'SqlitePlayer',
        password: 'password123',
      });

      const found = await sqliteRepo.getAccountByUsername('sqliteplayer');
      expect(found).not.toBeNull();
      expect(found?.username).toBe('SqlitePlayer');

      const verified = await auth.getSessionFromCookieHeader(reg.cookieHeader);
      expect(verified?.profile.id).toBe(reg.profile.id);
    });

    it('executes batch boss kill rewards for accounts and guests in single transaction', async () => {
      const reg1 = await registerTestUser(auth, {
        email: 'pa@example.com',
        username: 'PlayerA',
        password: 'password123',
      });
      const reg2 = await registerTestUser(auth, {
        email: 'pb@example.com',
        username: 'PlayerB',
        password: 'password123',
      });
      const guest = await guestProgress.ensureGuestToken();

      await rewardService.grantBossKillRewardsBatch(
        [
          { id: 'p1', userId: reg1.profile.id },
          { id: 'p2', userId: reg2.profile.id },
          { id: 'p3', guestTokenHash: guest.guestTokenHash },
          { id: 'bot1', isBot: true },
        ],
        { bossTokens: 20, seasonXp: 120 }
      );

      const accA = (await sqliteRepo.getAccountById(reg1.profile.id))!;
      const accB = (await sqliteRepo.getAccountById(reg2.profile.id))!;
      const guestProg = (await sqliteRepo.getGuestProgress(
        guest.guestTokenHash
      ))!;

      expect(accA.bossTokens).toBe(20);
      expect(accA.totalBossKills).toBe(1);
      expect(accB.bossTokens).toBe(20);
      expect(guestProg.bossTokens).toBe(20);
      expect(guestProg.seasonXp).toBe(120);
    });

    it('prevents double-spending and negative balances on parallel purchase attempts', async () => {
      const reg = await registerTestUser(auth, {
        email: 'balance@example.com',
        username: 'BalanceTester',
        password: 'password123',
      });
      const acc = (await sqliteRepo.getAccountById(reg.profile.id))!;
      acc.bossTokens = 40; // Exactly enough for 1 cyber_hex skin (cost 40)
      await sqliteRepo.updateAccount(acc);

      const results = await Promise.allSettled([
        shop.buyItem(reg.profile.id, 'offer_skin_cyber_hex'),
        shop.buyItem(reg.profile.id, 'offer_skin_cyber_hex'),
        shop.buyItem(reg.profile.id, 'offer_skin_cyber_hex'),
      ]);

      const successCount = results.filter((r) => r.status === 'fulfilled').length;
      const failCount = results.filter((r) => r.status === 'rejected').length;

      expect(successCount).toBe(1);
      expect(failCount).toBe(2);

      const finalAcc = (await sqliteRepo.getAccountById(reg.profile.id))!;
      expect(finalAcc.bossTokens).toBe(0);
      expect(finalAcc.bossTokens).toBeGreaterThanOrEqual(0);
    });
  });

  describe('6. HTTP API & Dev-Payments Guard', () => {
    let serverApp: ReturnType<typeof createGameServer>;
    let testPort: number;
    let baseUrl: string;

    beforeEach(async () => {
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

        // 1. Register a user via Better Auth HTTP API
        const regRes = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: baseUrl,
          },
          body: JSON.stringify({
            email: 'httpuser@example.com',
            name: 'HttpUser',
            username: 'HttpUser',
            password: 'password123',
          }),
        });
        expect(regRes.status).toBe(200);
        const cookiePair = regRes.headers
          .getSetCookie()
          .map((c) => c.split(';')[0])
          .join('; ');
        expect(cookiePair).toContain('better-auth.session_token=');

        const profileRes = await fetch(`${baseUrl}/api/profile`, {
          headers: { Cookie: cookiePair },
        });
        const profileData = (await profileRes.json()) as any;
        expect(profileData.authenticated).toBe(true);
        expect(profileData.profile.username).toBe('HttpUser');
        const userId = profileData.profile.id;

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

    it('reads guest progress via x-guest-token without setting cookies on GET, supports HTTP claim-guest, sign-out, and username/email sign-in', async () => {
      const guest = await serverApp.guestProgressService.ensureGuestToken();
      await serverApp.rewardService.grantBossKillRewardsBatch(
        [{ id: 'p_g', guestTokenHash: guest.guestTokenHash }],
        { bossTokens: 35, seasonXp: 180 }
      );

      // 1. GET /api/profile reads x-guest-token and does NOT emit Set-Cookie on GET
      const profileGuestRes = await fetch(`${baseUrl}/api/profile`, {
        headers: { 'x-guest-token': guest.guestToken },
      });
      expect(profileGuestRes.status).toBe(200);
      const profileGuestData = (await profileGuestRes.json()) as any;
      expect(profileGuestData.guestProgress).toEqual({
        bossTokens: 35,
        seasonXp: 180,
        claimed: false,
      });
      expect(profileGuestRes.headers.getSetCookie()).toEqual([]);
      const guestCookiePair = `${GUEST_COOKIE_NAME}=${guest.guestToken}`;

      // 2. Register via Better Auth HTTP endpoint
      const regRes = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: guestCookiePair,
        },
        body: JSON.stringify({
          email: 'httpguest@example.com',
          name: 'HttpGuestPilot',
          username: 'HttpGuestPilot',
          password: 'password123',
        }),
      });
      expect(regRes.status).toBe(200);
      const sessionCookiePair = regRes.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');

      // 3. Claim guest progress using only cookies (survives OAuth redirects)
      const claimRes = await fetch(`${baseUrl}/api/auth/claim-guest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: `${sessionCookiePair}; ${guestCookiePair}`,
        },
        body: JSON.stringify({}),
      });
      expect(claimRes.status).toBe(200);
      const claimData = (await claimRes.json()) as any;
      expect(claimData.bossTokens).toBe(35);
      expect(claimData.seasonXp).toBe(180);
      expect(claimData.profile.bossTokens).toBe(35);
      expect(
        claimRes.headers
          .getSetCookie()
          .some((c) => c.startsWith(`${GUEST_COOKIE_NAME}=;`) && c.includes('Max-Age=0'))
      ).toBe(true);

      // 4. Sign out and sign back in by username then by email
      const signOutRes = await fetch(`${baseUrl}/api/auth/sign-out`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: sessionCookiePair,
        },
        body: JSON.stringify({}),
      });
      expect(signOutRes.status).toBe(200);

      const signInUserRes = await fetch(`${baseUrl}/api/auth/sign-in/username`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
        },
        body: JSON.stringify({
          username: 'HttpGuestPilot',
          password: 'password123',
        }),
      });
      expect(signInUserRes.status).toBe(200);

      const signInEmailRes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
        },
        body: JSON.stringify({
          email: 'httpguest@example.com',
          password: 'password123',
        }),
      });
      expect(signInEmailRes.status).toBe(200);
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
        const res = await fetch(`${baseUrl}/api/auth/sign-in/username`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: baseUrl,
            'X-Forwarded-For': `203.0.113.${i + 1}`,
          },
          body: JSON.stringify({ username: 'NonExistent', password: 'password123' }),
        });
        expect(res.status).toBe(401);
      }

      const blockedRes = await fetch(`${baseUrl}/api/auth/sign-in/username`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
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
      const regRes = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
        },
        body: JSON.stringify({
          email: 'joinspam@example.com',
          name: 'JoinSpamUser',
          username: 'JoinSpamUser',
          password: 'password123',
        }),
      });
      expect(regRes.status).toBe(200);
      const regData = (await regRes.json()) as any;
      const userId = String(regData.user.id);
      const cookieHeader = toCookieHeader(regRes.headers.getSetCookie());

      const acc = (await serverApp.storageRepo.getAccountById(userId))!;
      acc.bossTokens = 100;
      await serverApp.storageRepo.updateAccount(acc);
      await serverApp.shopService.buyItem(userId, 'offer_boost_xp_magnet');

      const ws = new WebSocket(`ws://127.0.0.1:${testPort}`, {
        headers: {
          Cookie: cookieHeader,
        },
      });
      await new Promise<void>((resolve) => ws.once('open', resolve));

      const messages: any[] = [];
      let resolveFirstWelcome!: () => void;
      const firstWelcomePromise = new Promise<void>((resolve) => {
        resolveFirstWelcome = resolve;
      });
      ws.on('message', (data) => {
        const parsed = JSON.parse(data.toString());
        messages.push(parsed);
        if (parsed.type === 'welcome') {
          resolveFirstWelcome();
        }
      });

      // 1. Send first join, wait for welcome, then re-equip boost and spam join 5 more times
      ws.send(JSON.stringify({ type: 'join', name: 'Spammer', role: 'DD' }));
      await firstWelcomePromise;

      // Buy another boost while connected and try to consume it via join-spam
      await serverApp.shopService.buyItem(userId, 'offer_boost_starter_perk');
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

      await new Promise((r) => setTimeout(r, 80));

      const welcomes = messages.filter((m) => m.type === 'welcome');
      const pongs = messages.filter((m) => m.type === 'pong');
      const rateLimitErrors = messages.filter(
        (m) => m.type === 'error' && m.code === 'RATE_LIMITED'
      );

      expect(welcomes).toHaveLength(1);
      expect(welcomes[0].guestToken).toBeUndefined();
      expect(pongs).toHaveLength(WS_MAX_PINGS_PER_SEC);
      expect(rateLimitErrors.length).toBeGreaterThanOrEqual(5 + 3 + 3);

      // Only 1 room created and the second boost was NOT consumed by join-spam
      expect(serverApp.roomManager.roomCount).toBe(1);
      const updatedAcc = (await serverApp.storageRepo.getAccountById(userId))!;
      expect(updatedAcc.activeBoosts).toEqual(['boost_starter_perk']);

      ws.close();
    });
  });
});
