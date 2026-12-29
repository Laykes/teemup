import type http from 'node:http';
import { hasJsonContentType, readJsonBody } from '../http/bodyParser.js';
import { getClientIp } from '../http/clientIp.js';
import { isOriginAllowed } from '../http/originPolicy.js';
import { RateLimiter } from '../http/rateLimiter.js';
import type { RoomManager } from '../roomManager.js';
import type {
  AuthService,
  ResolvedAuthSession,
} from '../services/authService.js';
import type { BattlePassService } from '../services/battlePassService.js';
import { ServiceError } from '../services/errors.js';
import type { GuestProgressService } from '../services/guestProgressService.js';
import type { ShopService } from '../services/shopService.js';
import type { TalentService } from '../services/talentService.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface ApiRateLimiters {
  auth: RateLimiter;
  user: RateLimiter;
  profile: RateLimiter;
}

export function createApiRateLimiters(): ApiRateLimiters {
  return {
    auth: new RateLimiter(60_000, 5), // 5/min per IP
    user: new RateLimiter(60_000, 30), // 30/min per user
    profile: new RateLimiter(60_000, 60), // 60/min per IP
  };
}

export interface ApiContext {
  authService: AuthService;
  guestProgressService: GuestProgressService;
  shopService: ShopService;
  battlePassService: BattlePassService;
  talentService?: TalentService;
  roomManager?: RoomManager;
  trustedProxies?: boolean | string[];
  allowedOrigins?: string[];
  rateLimiters?: ApiRateLimiters;
  onGuestClaimed?: (guestTokenHash: string, claimedByUserId: string) => void;
}

export type RouteAuthMode = 'none' | 'optional' | 'required';
export type RouteRateLimitMode = 'user' | 'auth-ip' | 'profile-ip';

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
  rateLimit?: RouteRateLimitMode;
  rateLimitPaths?: ReadonlySet<string>;
  parseBody?: boolean;
  requireJsonContentType?: boolean;
  /** Skip Origin check only for explicitly signed server-to-server webhooks (e.g. Stripe). */
  skipOriginCheck?: boolean;
  handler: (
    routeCtx: RouteRequestContext
  ) => Promise<ApiRouteResult | void> | ApiRouteResult | void;
}

export const exactPath =
  (path: string) =>
  (pathname: string): boolean =>
    pathname === path;

export function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  data: unknown,
  headers: Record<string, string> = {},
  onEnd?: () => void
): void {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(payload)),
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  if (onEnd) {
    res.end(payload, onEnd);
  } else {
    res.end(payload);
  }
}

export async function dispatchApiRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  ctx: ApiContext,
  rateLimiters: ApiRateLimiters,
  routes: readonly ApiRouteDefinition[]
): Promise<boolean> {
  const pathname = url.pathname;
  if (pathname !== '/api' && !pathname.startsWith('/api/')) {
    return false;
  }

  const method = (req.method ?? 'GET').toUpperCase();
  const matchingPathRoutes = routes.filter((candidate) =>
    candidate.match(pathname)
  );
  if (matchingPathRoutes.length === 0) {
    sendJson(res, 404, {
      error: 'NOT_FOUND',
      message: 'API route not found.',
    });
    return true;
  }

  const route = matchingPathRoutes.find(
    (candidate) => !candidate.method || candidate.method === method
  );
  if (!route) {
    const allowedMethods = Array.from(
      new Set(
        matchingPathRoutes
          .map((candidate) => candidate.method)
          .filter((m): m is string => Boolean(m))
      )
    );
    sendJson(
      res,
      405,
      {
        error: 'METHOD_NOT_ALLOWED',
        message: `Method ${method} not allowed for this API route.`,
      },
      allowedMethods.length > 0 ? { Allow: allowedMethods.join(', ') } : {}
    );
    return true;
  }

  const clientIp = getClientIp(req, ctx.trustedProxies);

  try {
    route.guard?.();

    if (
      MUTATING_METHODS.has(method) &&
      !route.skipOriginCheck &&
      !isOriginAllowed(req, ctx.allowedOrigins)
    ) {
      sendJson(res, 403, {
        error: 'FORBIDDEN_ORIGIN',
        message: 'Request origin is not allowed.',
      });
      return true;
    }

    if (
      route.rateLimit === 'auth-ip' &&
      method === 'POST' &&
      (!route.rateLimitPaths || route.rateLimitPaths.has(pathname))
    ) {
      if (!rateLimiters.auth.isAllowed(clientIp)) {
        sendJson(res, 429, {
          error: 'TOO_MANY_REQUESTS',
          message:
            'Too many authentication attempts. Please try again in a minute.',
        });
        return true;
      }
    } else if (route.rateLimit === 'profile-ip') {
      if (!rateLimiters.profile.isAllowed(clientIp)) {
        sendJson(res, 429, {
          error: 'TOO_MANY_REQUESTS',
          message: 'Too many profile requests. Please slow down.',
        });
        return true;
      }
    }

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
      if (!rateLimiters.user.isAllowed(session!.profile.id)) {
        sendJson(res, 429, {
          error: 'TOO_MANY_REQUESTS',
          message: 'Rate limit reached.',
        });
        return true;
      }
    }

    let body: Record<string, any> = {};
    if (route.parseBody) {
      body = await readJsonBody(req);
    } else if (route.requireJsonContentType && !hasJsonContentType(req)) {
      throw new ServiceError(
        'UNSUPPORTED_MEDIA_TYPE',
        'Content-Type must be application/json.',
        415
      );
    }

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
  } catch (err: unknown) {
    if (!res.headersSent) {
      if (err instanceof ServiceError) {
        const isPayloadTooLarge = err.statusCode === 413;
        sendJson(
          res,
          err.statusCode,
          {
            error: err.code,
            message: err.message,
          },
          isPayloadTooLarge ? { Connection: 'close' } : {},
          isPayloadTooLarge
            ? () => {
                if (typeof req.destroy === 'function') {
                  req.destroy();
                }
              }
            : undefined
        );
      } else {
        console.error(`[API] Unhandled error in ${method} ${pathname}:`, err);
        sendJson(res, 500, {
          error: 'INTERNAL_ERROR',
          message: 'Internal server error.',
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
