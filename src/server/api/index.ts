import type http from 'node:http';
import { CONFIG_VERSION } from '../../shared/config.js';
import type { RoomManager } from '../roomManager.js';
import type { AuthService, ResolvedAuthSession } from '../services/authService.js';
import type { BattlePassService } from '../services/battlePassService.js';
import { ServiceError } from '../services/errors.js';
import {
  buildGuestCookie,
  clearGuestCookie,
  extractGuestToken,
  GuestProgressService,
} from '../services/guestProgressService.js';
import type { ShopService } from '../services/shopService.js';
import { toPublicProfile } from '../services/storageRepository.js';

export class RateLimiter {
  private windows = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number = 60_000,
    private readonly defaultLimit: number = 30
  ) {}

  public isAllowed(
    key: string,
    limit = this.defaultLimit,
    nowMs = Date.now()
  ): boolean {
    let timestamps = this.windows.get(key);
    if (!timestamps) {
      timestamps = [];
      this.windows.set(key, timestamps);
    }

    const cutoff = nowMs - this.windowMs;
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

export interface ApiRateLimiters {
  auth: RateLimiter;
  user: RateLimiter;
}

export function createApiRateLimiters(): ApiRateLimiters {
  return {
    auth: new RateLimiter(60_000, 5), // 5/min per IP
    user: new RateLimiter(60_000, 30), // 30/min per user
  };
}

export interface ApiContext {
  authService: AuthService;
  guestProgressService: GuestProgressService;
  shopService: ShopService;
  battlePassService: BattlePassService;
  roomManager?: RoomManager;
  trustedProxies?: boolean | string[];
  rateLimiters?: ApiRateLimiters;
}

export async function readJsonBody(
  req: http.IncomingMessage
): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 65536) {
        reject(new ServiceError('PAYLOAD_TOO_LARGE', 'Payload too large', 413));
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
        reject(new ServiceError('INVALID_JSON', 'Invalid JSON format', 400));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  data: unknown,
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

  return new Set(rawEnv.split(',').map(normalizeIp).filter(Boolean));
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

function isDevPaymentsEnabled(): boolean {
  return (
    process.env.NODE_ENV !== 'production' &&
    process.env.ENABLE_DEV_PAYMENTS === '1'
  );
}

const RATE_LIMITED_AUTH_PATHS = new Set([
  '/api/auth/sign-in/email',
  '/api/auth/sign-in/username',
  '/api/auth/sign-in/social',
  '/api/auth/sign-up/email',
  '/api/auth/request-password-reset',
  '/api/auth/send-verification-email',
]);

export type RouteAuthMode = 'none' | 'optional' | 'required';

export interface RouteRequestContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  pathname: string;
  method: string;
  clientIp: string;
  session: ResolvedAuthSession | null;
  body: Record<string, any>;
  ctx: ApiContext;
  rateLimiters: ApiRateLimiters;
}

export interface ApiRouteResult {
  statusCode?: number;
  body: unknown;
  headers?: Record<string, string>;
}

export interface ApiRouteDefinition {
  method?: string;
  match: (pathname: string) => boolean;
  guard?: () => void;
  auth: RouteAuthMode;
  rateLimit?: 'user' | 'auth-ip';
  parseBody?: boolean;
  handler: (
    routeCtx: RouteRequestContext
  ) => Promise<ApiRouteResult | void> | ApiRouteResult | void;
}

const exactPath =
  (path: string) =>
  (pathname: string): boolean =>
    pathname === path;

export const API_ROUTES: readonly ApiRouteDefinition[] = [
  {
    method: 'GET',
    match: exactPath('/api/health'),
    auth: 'none',
    handler: ({ ctx }) => ({
      body: {
        status: 'ok',
        rooms: ctx.roomManager?.roomCount ?? 0,
        configVersion: CONFIG_VERSION,
      },
    }),
  },
  {
    method: 'GET',
    match: exactPath('/api/profile'),
    auth: 'optional',
    handler: async ({ req, url, session, ctx }) => {
      const seasonConfig = ctx.battlePassService.getSeasonConfig();
      const devPaymentsEnabled = isDevPaymentsEnabled();

      const { token: guestToken, fromCookie } = extractGuestToken(
        {
          cookieHeader: req.headers.cookie,
          headerToken: req.headers['x-guest-token'],
          queryToken: url.searchParams.get('guestToken'),
        },
        ['cookie', 'query', 'header']
      );

      await ctx.guestProgressService.refreshGuestIfValid(guestToken);
      const guestStatus = guestToken
        ? ctx.guestProgressService.getGuestStatus(guestToken)
        : null;

      const headers: Record<string, string> = {};
      if (!fromCookie && guestToken && guestStatus && !guestStatus.claimed) {
        headers['Set-Cookie'] = buildGuestCookie(guestToken);
      }

      const authMeta = {
        email: session?.authUser.email ?? null,
        emailVerified: session?.authUser.emailVerified ?? false,
        username: session?.authUser.username ?? null,
        hasUsername: Boolean(session?.authUser.username),
        enabledSocialProviders: ctx.authService.getEnabledSocialProviders(),
      };

      if (session) {
        const seasonProgress = ctx.battlePassService.getSeasonProgress(
          session.profile.id,
          seasonConfig.id
        );
        return {
          headers,
          body: {
            authenticated: true,
            profile: toPublicProfile(session.profile),
            authMeta,
            seasonProgress,
            guestProgress: guestStatus,
            guest: guestStatus,
            seasonConfig,
            devPaymentsEnabled,
          },
        };
      }

      return {
        headers,
        body: {
          authenticated: false,
          profile: null,
          authMeta,
          guestProgress: guestStatus,
          guest: guestStatus,
          seasonProgress: null,
          seasonConfig,
          devPaymentsEnabled,
        },
      };
    },
  },
  // Registered before the Better Auth wildcard delegate
  {
    method: 'POST',
    match: exactPath('/api/auth/claim-guest'),
    auth: 'required',
    rateLimit: 'user',
    parseBody: true,
    handler: async ({ req, session, body, ctx }) => {
      const { token: guestToken } = extractGuestToken(
        {
          bodyToken: body.guestToken,
          cookieHeader: req.headers.cookie,
          headerToken: req.headers['x-guest-token'],
        },
        ['body', 'cookie', 'header']
      );

      const result = await ctx.guestProgressService.claimGuestProgressAsync(
        session!.profile.id,
        guestToken
      );

      return {
        headers: { 'Set-Cookie': clearGuestCookie() },
        body: {
          success: true,
          bossTokens: result.bossTokens,
          seasonXp: result.seasonXp,
          profile: result.profile,
          seasonProgress: result.seasonProgress,
        },
      };
    },
  },
  {
    match: (pathname) =>
      pathname === '/api/auth' || pathname.startsWith('/api/auth/'),
    auth: 'none',
    rateLimit: 'auth-ip',
    handler: async ({ req, res, ctx }) => {
      await ctx.authService.handleHttpAuthRequest(req, res);
    },
  },
  {
    method: 'POST',
    match: exactPath('/api/shop/buy'),
    auth: 'required',
    rateLimit: 'user',
    parseBody: true,
    handler: ({ session, body, ctx }) => {
      const profile = ctx.shopService.buyItem(
        session!.profile.id,
        String(body.offerId ?? '')
      );
      return { body: { success: true, profile } };
    },
  },
  {
    method: 'POST',
    match: exactPath('/api/shop/equip'),
    auth: 'required',
    rateLimit: 'user',
    parseBody: true,
    handler: ({ session, body, ctx }) => {
      const profile = ctx.shopService.equipCosmetic(
        session!.profile.id,
        String(body.itemId ?? '')
      );
      ctx.roomManager?.updatePlayerCosmetics(
        session!.profile.id,
        profile.equippedSkin,
        profile.equippedTrail
      );
      return { body: { success: true, profile } };
    },
  },
  {
    method: 'POST',
    match: exactPath('/api/battlepass/upgrade'),
    auth: 'required',
    rateLimit: 'user',
    handler: ({ session, ctx }) => {
      const result = ctx.battlePassService.upgradeToPremiumPass(
        session!.profile.id
      );
      return {
        body: {
          success: true,
          profile: result.profile,
          seasonProgress: result.seasonProgress,
        },
      };
    },
  },
  {
    method: 'POST',
    match: exactPath('/api/battlepass/claim'),
    auth: 'required',
    rateLimit: 'user',
    parseBody: true,
    handler: ({ session, body, ctx }) => {
      const tier = Number(body.tier);
      const track = body.track === 'PREMIUM' ? 'PREMIUM' : 'FREE';
      const result = ctx.battlePassService.claimTierReward(
        session!.profile.id,
        tier,
        track
      );
      return {
        body: {
          success: true,
          profile: result.profile,
          seasonProgress: result.seasonProgress,
          reward: result.reward,
        },
      };
    },
  },
  {
    method: 'POST',
    match: exactPath('/api/payments/dev-topup'),
    guard: () => {
      if (!isDevPaymentsEnabled()) {
        throw new ServiceError('NOT_FOUND', 'Dev payments disabled', 404);
      }
    },
    auth: 'optional',
    parseBody: true,
    handler: ({ session, body, ctx }) => {
      const userId = String(body.userId || session?.profile.id || '');
      if (!userId) {
        throw new ServiceError('MISSING_USER_ID', 'userId required.', 400);
      }

      const gemsAmount = Number(body.gemsAmount ?? body.amount ?? 100);
      const eventId = String(
        body.eventId || `dev_${Date.now()}_${Math.random()}`
      );
      const result = ctx.shopService.processPaymentWebhookStub({
        userId,
        gemsAmount,
        eventId,
      });

      return {
        body: {
          success: true,
          profile: result.profile,
          duplicate: result.duplicate,
        },
      };
    },
  },
];

async function dispatchApiRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  ctx: ApiContext,
  rateLimiters: ApiRateLimiters
): Promise<boolean> {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/')) {
    return false;
  }

  const method = (req.method ?? 'GET').toUpperCase();
  const route = API_ROUTES.find(
    (candidate) =>
      (!candidate.method || candidate.method === method) &&
      candidate.match(pathname)
  );
  if (!route) {
    return false;
  }

  const clientIp = getClientIp(req, ctx.trustedProxies);

  try {
    route.guard?.();

    const session =
      route.auth === 'none'
        ? null
        : await ctx.authService.getSessionFromHeaders(req.headers);

    if (route.auth === 'required' && !session) {
      sendJson(res, 401, {
        error: 'UNAUTHORIZED',
        message: 'Not authenticated.',
      });
      return true;
    }

    if (route.rateLimit === 'user') {
      if (!rateLimiters.user.isAllowed(session!.profile.id, 30)) {
        sendJson(res, 429, {
          error: 'TOO_MANY_REQUESTS',
          message: 'Rate limit reached.',
        });
        return true;
      }
    } else if (
      route.rateLimit === 'auth-ip' &&
      method === 'POST' &&
      RATE_LIMITED_AUTH_PATHS.has(pathname)
    ) {
      if (!rateLimiters.auth.isAllowed(clientIp, 5)) {
        sendJson(res, 429, {
          error: 'TOO_MANY_REQUESTS',
          message:
            'Too many authentication attempts. Please try again in a minute.',
        });
        return true;
      }
    }

    const body = route.parseBody ? await readJsonBody(req) : {};

    const result = await route.handler({
      req,
      res,
      url,
      pathname,
      method,
      clientIp,
      session,
      body,
      ctx,
      rateLimiters,
    });

    if (result) {
      sendJson(res, result.statusCode ?? 200, result.body, result.headers);
    }
    return true;
  } catch (err: any) {
    if (!res.headersSent) {
      if (err instanceof ServiceError) {
        sendJson(res, err.statusCode, {
          error: err.code,
          message: err.message,
        });
      } else {
        sendJson(res, 500, {
          error: 'INTERNAL_ERROR',
          message: err?.message || 'Internal server error',
        });
      }
    }
    return true;
  }
}

export interface ApiRouter {
  rateLimiters: ApiRateLimiters;
  handleRequest: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL
  ) => Promise<boolean>;
}

/** Creates an API request router bound to per-server rate limiters. */
export function createApiRouter(ctx: ApiContext): ApiRouter {
  const rateLimiters = ctx.rateLimiters ?? createApiRateLimiters();
  return {
    rateLimiters,
    handleRequest: (req, res, url) =>
      dispatchApiRoute(req, res, url, ctx, rateLimiters),
  };
}

export async function handleApiRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  ctx: ApiContext
): Promise<boolean> {
  return dispatchApiRoute(
    req,
    res,
    url,
    ctx,
    ctx.rateLimiters ?? createApiRateLimiters()
  );
}
