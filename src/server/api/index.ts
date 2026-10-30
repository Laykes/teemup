import type http from 'node:http';
import { AuthService, ServiceError } from '../services/authService.js';
import type { BattlePassService } from '../services/battlePassService.js';
import type { ShopService } from '../services/shopService.js';
import type {
  AccountProfile,
  IStorageRepository,
} from '../services/storageRepository.js';
import { toPublicProfile } from '../services/storageRepository.js';
import type { RoomManager } from '../roomManager.js';

export interface ApiContext {
  authService: AuthService;
  shopService: ShopService;
  battlePassService: BattlePassService;
  storageRepo: IStorageRepository;
  roomManager?: RoomManager;
  trustedProxies?: boolean | string[];
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const list: Record<string, string> = {};
  if (!cookieHeader) return list;

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx < 0) continue;
    const key = pair.substring(0, idx).trim();
    const val = pair.substring(idx + 1).trim();
    try {
      list[key] = decodeURIComponent(val);
    } catch {
      list[key] = val;
    }
  }
  return list;
}

export function buildSessionCookie(
  token: string,
  maxAgeSec = 30 * 24 * 3600
): string {
  const isProd = process.env.NODE_ENV === 'production';
  const secure = isProd ? '; Secure' : '';
  return `ta_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secure}`;
}

export function clearSessionCookie(): string {
  const isProd = process.env.NODE_ENV === 'production';
  const secure = isProd ? '; Secure' : '';
  return `ta_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}

export class RateLimiter {
  private windows = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number = 60_000,
    private readonly defaultLimit: number = 30
  ) {}

  public isAllowed(key: string, limit = this.defaultLimit, nowMs = Date.now()): boolean {
    let timestamps = this.windows.get(key);
    if (!timestamps) {
      timestamps = [];
      this.windows.set(key, timestamps);
    }

    const cutoff = nowMs - this.windowMs;
    // Filter timestamps
    const active = timestamps.filter((t) => t > cutoff);
    if (active.length >= limit) {
      this.windows.set(key, active);
      return false;
    }

    active.push(nowMs);
    this.windows.set(key, active);
    return true;
  }

  public reset(): void {
    this.windows.clear();
  }
}

export const authRateLimiter = new RateLimiter(60_000, 5); // 5/min per IP
export const userRateLimiter = new RateLimiter(60_000, 30); // 30/min per user

export async function readJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 65536) {
        reject(new ServiceError('PAYLOAD_TOO_LARGE', 'Payload zu groß', 413));
      }
    });
    req.on('end', () => {
      if (!data.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new ServiceError('INVALID_JSON', 'Ungültiges JSON-Format', 400));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  data: any,
  headers: Record<string, string> = {}
): void {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

function normalizeIp(ip: string): string {
  const trimmed = ip.trim();
  if (trimmed.toLowerCase().startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  return trimmed;
}

function resolveTrustedProxies(
  configured?: boolean | string[]
): boolean | Set<string> {
  if (typeof configured === 'boolean') {
    return configured;
  }
  if (Array.isArray(configured)) {
    return new Set(configured.map(normalizeIp).filter(Boolean));
  }

  const rawEnv = (
    process.env.TRUSTED_PROXIES ??
    process.env.TRUST_PROXY ??
    ''
  ).trim();
  if (!rawEnv || rawEnv === '0' || rawEnv.toLowerCase() === 'false') {
    return false;
  }
  if (rawEnv === '1' || rawEnv.toLowerCase() === 'true') {
    return true;
  }

  return new Set(
    rawEnv
      .split(',')
      .map(normalizeIp)
      .filter(Boolean)
  );
}

export function getClientIp(
  req: http.IncomingMessage,
  trustedProxiesConfig?: boolean | string[]
): string {
  const remoteIp = normalizeIp(req.socket?.remoteAddress ?? '127.0.0.1');
  const trusted = resolveTrustedProxies(trustedProxiesConfig);

  if (!trusted) {
    return remoteIp;
  }

  if (trusted instanceof Set && !trusted.has(remoteIp)) {
    return remoteIp;
  }

  const rawForwarded = req.headers['x-forwarded-for'];
  const forwardedHeader = Array.isArray(rawForwarded)
    ? rawForwarded.join(',')
    : rawForwarded;

  if (typeof forwardedHeader === 'string' && forwardedHeader.trim()) {
    const hops = forwardedHeader
      .split(',')
      .map(normalizeIp)
      .filter(Boolean);

    if (hops.length > 0) {
      if (trusted instanceof Set) {
        for (let i = hops.length - 1; i >= 0; i--) {
          if (!trusted.has(hops[i])) {
            return hops[i];
          }
        }
        return hops[0];
      }
      return hops[hops.length - 1];
    }
  }

  return remoteIp;
}

function getSessionUser(
  req: http.IncomingMessage,
  authService: AuthService
): AccountProfile | null {
  const cookies = parseCookies(req.headers.cookie);
  const sessionToken = cookies.ta_session;
  if (!sessionToken) return null;
  return authService.verifySession(sessionToken);
}

export async function handleApiRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  ctx: ApiContext
): Promise<boolean> {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/')) {
    return false;
  }

  const clientIp = getClientIp(req, ctx.trustedProxies);
  const method = req.method?.toUpperCase();

  try {
    // 1. GET /api/profile
    if (pathname === '/api/profile' && method === 'GET') {
      const user = getSessionUser(req, ctx.authService);
      const seasonConfig = ctx.battlePassService.getSeasonConfig();
      const devPaymentsEnabled =
        process.env.NODE_ENV !== 'production' &&
        process.env.ENABLE_DEV_PAYMENTS === '1';

      const headerGuestToken =
        typeof req.headers['x-guest-token'] === 'string'
          ? req.headers['x-guest-token'].trim()
          : '';
      const guestToken = url.searchParams.get('guestToken') || headerGuestToken;
      const guestStatus = guestToken
        ? ctx.authService.getGuestStatus(guestToken)
        : null;

      if (user) {
        const seasonProgress = ctx.battlePassService.getSeasonProgress(
          user.id,
          seasonConfig.id
        );
        sendJson(res, 200, {
          authenticated: true,
          profile: toPublicProfile(user),
          seasonProgress,
          guestProgress: guestStatus,
          guest: guestStatus,
          seasonConfig,
          devPaymentsEnabled,
        });
        return true;
      }

      sendJson(res, 200, {
        authenticated: false,
        profile: null,
        guestProgress: guestStatus,
        guest: guestStatus,
        seasonProgress: null,
        seasonConfig,
        devPaymentsEnabled,
      });
      return true;
    }

    // 2. POST /api/auth/register
    if (pathname === '/api/auth/register' && method === 'POST') {
      if (!authRateLimiter.isAllowed(clientIp, 5)) {
        sendJson(res, 429, {
          error: 'TOO_MANY_REQUESTS',
          message: 'Zu viele Registrierungsversuche. Bitte versuche es in einer Minute erneut.',
        });
        return true;
      }

      const body = await readJsonBody(req);
      const result = await ctx.authService.register({
        username: String(body.username ?? '').trim(),
        password: String(body.password ?? ''),
        guestToken: body.guestToken ? String(body.guestToken).trim() : undefined,
      });

      const cookieHeader = buildSessionCookie(result.sessionToken);
      sendJson(
        res,
        200,
        {
          success: true,
          profile: result.profile,
          seasonProgress: result.seasonProgress,
          claimedGuest: result.claimedGuest,
        },
        { 'Set-Cookie': cookieHeader }
      );
      return true;
    }

    // 3. POST /api/auth/login
    if (pathname === '/api/auth/login' && method === 'POST') {
      if (!authRateLimiter.isAllowed(clientIp, 5)) {
        sendJson(res, 429, {
          error: 'TOO_MANY_REQUESTS',
          message: 'Zu viele Login-Versuche. Bitte versuche es in einer Minute erneut.',
        });
        return true;
      }

      const body = await readJsonBody(req);
      const result = await ctx.authService.login({
        username: String(body.username ?? '').trim(),
        password: String(body.password ?? ''),
        guestToken: body.guestToken ? String(body.guestToken).trim() : undefined,
      });

      const cookieHeader = buildSessionCookie(result.sessionToken);
      sendJson(
        res,
        200,
        {
          success: true,
          profile: result.profile,
          seasonProgress: result.seasonProgress,
          claimedGuest: result.claimedGuest,
        },
        { 'Set-Cookie': cookieHeader }
      );
      return true;
    }

    // 4. POST /api/auth/logout
    if (pathname === '/api/auth/logout' && method === 'POST') {
      const cookies = parseCookies(req.headers.cookie);
      if (cookies.ta_session) {
        ctx.authService.logout(cookies.ta_session);
      }
      sendJson(
        res,
        200,
        { success: true },
        { 'Set-Cookie': clearSessionCookie() }
      );
      return true;
    }

    // 5. POST /api/auth/claim-guest
    if (pathname === '/api/auth/claim-guest' && method === 'POST') {
      const user = getSessionUser(req, ctx.authService);
      if (!user) {
        sendJson(res, 401, { error: 'UNAUTHORIZED', message: 'Nicht angemeldet.' });
        return true;
      }

      if (!userRateLimiter.isAllowed(user.id, 30)) {
        sendJson(res, 429, { error: 'TOO_MANY_REQUESTS', message: 'Rate-Limit erreicht.' });
        return true;
      }

      const body = await readJsonBody(req);
      const guestToken = String(body.guestToken ?? '').trim();
      const result = ctx.authService.claimGuestProgress(user.id, guestToken);
      sendJson(res, 200, {
        success: true,
        bossTokens: result.bossTokens,
        seasonXp: result.seasonXp,
        profile: result.profile,
        seasonProgress: result.seasonProgress,
      });
      return true;
    }

    // 6. POST /api/shop/buy
    if (pathname === '/api/shop/buy' && method === 'POST') {
      const user = getSessionUser(req, ctx.authService);
      if (!user) {
        sendJson(res, 401, { error: 'UNAUTHORIZED', message: 'Nicht angemeldet.' });
        return true;
      }

      if (!userRateLimiter.isAllowed(user.id, 30)) {
        sendJson(res, 429, { error: 'TOO_MANY_REQUESTS', message: 'Rate-Limit erreicht.' });
        return true;
      }

      const body = await readJsonBody(req);
      const offerId = String(body.offerId ?? '');
      const profile = ctx.shopService.buyItem(user.id, offerId);
      sendJson(res, 200, { success: true, profile });
      return true;
    }

    // 7. POST /api/shop/equip
    if (pathname === '/api/shop/equip' && method === 'POST') {
      const user = getSessionUser(req, ctx.authService);
      if (!user) {
        sendJson(res, 401, { error: 'UNAUTHORIZED', message: 'Nicht angemeldet.' });
        return true;
      }

      if (!userRateLimiter.isAllowed(user.id, 30)) {
        sendJson(res, 429, { error: 'TOO_MANY_REQUESTS', message: 'Rate-Limit erreicht.' });
        return true;
      }

      const body = await readJsonBody(req);
      const itemId = String(body.itemId ?? '');
      const profile = ctx.shopService.equipCosmetic(user.id, itemId);

      // Sync active player in room if connected
      if (ctx.roomManager) {
        for (const room of ctx.roomManager.rooms.values()) {
          for (const player of room.players.values()) {
            if (player.userId === user.id) {
              player.equippedSkin = profile.equippedSkin;
              player.equippedTrail = profile.equippedTrail;
            }
          }
        }
      }

      sendJson(res, 200, { success: true, profile });
      return true;
    }

    // 8. POST /api/battlepass/upgrade
    if (pathname === '/api/battlepass/upgrade' && method === 'POST') {
      const user = getSessionUser(req, ctx.authService);
      if (!user) {
        sendJson(res, 401, { error: 'UNAUTHORIZED', message: 'Nicht angemeldet.' });
        return true;
      }

      if (!userRateLimiter.isAllowed(user.id, 30)) {
        sendJson(res, 429, { error: 'TOO_MANY_REQUESTS', message: 'Rate-Limit erreicht.' });
        return true;
      }

      const result = ctx.battlePassService.upgradeToPremiumPass(user.id);
      sendJson(res, 200, {
        success: true,
        profile: result.profile,
        seasonProgress: result.seasonProgress,
      });
      return true;
    }

    // 9. POST /api/battlepass/claim
    if (pathname === '/api/battlepass/claim' && method === 'POST') {
      const user = getSessionUser(req, ctx.authService);
      if (!user) {
        sendJson(res, 401, { error: 'UNAUTHORIZED', message: 'Nicht angemeldet.' });
        return true;
      }

      if (!userRateLimiter.isAllowed(user.id, 30)) {
        sendJson(res, 429, { error: 'TOO_MANY_REQUESTS', message: 'Rate-Limit erreicht.' });
        return true;
      }

      const body = await readJsonBody(req);
      const tier = Number(body.tier);
      const track = body.track === 'PREMIUM' ? 'PREMIUM' : 'FREE';

      const result = ctx.battlePassService.claimTierReward(
        user.id,
        tier,
        track
      );
      sendJson(res, 200, {
        success: true,
        profile: result.profile,
        seasonProgress: result.seasonProgress,
        reward: result.reward,
      });
      return true;
    }

    // 10. POST /api/payments/dev-topup
    if (pathname === '/api/payments/dev-topup' && method === 'POST') {
      const isAllowedDev =
        process.env.NODE_ENV !== 'production' &&
        process.env.ENABLE_DEV_PAYMENTS === '1';

      if (!isAllowedDev) {
        sendJson(res, 404, {
          error: 'NOT_FOUND',
          message: 'Dev payments disabled',
        });
        return true;
      }

      const body = await readJsonBody(req);
      const user = getSessionUser(req, ctx.authService);
      const userId = String(body.userId || user?.id || '');
      if (!userId) {
        sendJson(res, 400, {
          error: 'MISSING_USER_ID',
          message: 'userId erforderlich.',
        });
        return true;
      }

      const gemsAmount = Number(body.gemsAmount ?? body.amount ?? 100);
      const eventId = String(body.eventId || `dev_${Date.now()}_${Math.random()}`);

      const result = ctx.shopService.processPaymentWebhookStub({
        userId,
        gemsAmount,
        eventId,
      });

      sendJson(res, 200, {
        success: true,
        profile: result.profile,
        duplicate: result.duplicate,
      });
      return true;
    }

    return false;
  } catch (err: any) {
    if (err instanceof ServiceError) {
      sendJson(res, err.statusCode, {
        error: err.code,
        message: err.message,
      });
      return true;
    }

    sendJson(res, 500, {
      error: 'INTERNAL_ERROR',
      message: err?.message || 'Interner Serverfehler',
    });
    return true;
  }
}
