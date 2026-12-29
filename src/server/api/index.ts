import type http from 'node:http';
import {
  createApiRateLimiters,
  dispatchApiRoute,
  type ApiContext,
  type ApiRateLimiters,
  type ApiRouteDefinition,
  type ApiRouteResult,
  type ApiRouter,
  type RouteAuthMode,
  type RouteRateLimitMode,
  type RouteRequestContext,
} from './router.js';
import { authRoutes, RATE_LIMITED_AUTH_PATHS } from './routes/auth.js';
import { battlePassRoutes } from './routes/battlePass.js';
import { paymentRoutes } from './routes/payments.js';
import { profileRoutes } from './routes/profile.js';
import { shopRoutes } from './routes/shop.js';
import { systemRoutes } from './routes/system.js';
import { talentRoutes } from './routes/talents.js';

export {
  createApiRateLimiters,
  RATE_LIMITED_AUTH_PATHS,
  type ApiContext,
  type ApiRateLimiters,
  type ApiRouteDefinition,
  type ApiRouteResult,
  type ApiRouter,
  type RouteAuthMode,
  type RouteRateLimitMode,
  type RouteRequestContext,
};

export const API_ROUTES: readonly ApiRouteDefinition[] = [
  ...systemRoutes,
  ...profileRoutes,
  ...authRoutes,
  ...shopRoutes,
  ...battlePassRoutes,
  ...talentRoutes,
  ...paymentRoutes,
];

/** Creates an API request router bound to per-server rate limiters. */
export function createApiRouter(
  ctx: ApiContext,
  routes: readonly ApiRouteDefinition[] = API_ROUTES
): ApiRouter {
  const rateLimiters = ctx.rateLimiters ?? createApiRateLimiters();
  return {
    rateLimiters,
    handleRequest: (req, res, url) =>
      dispatchApiRoute(req, res, url, ctx, rateLimiters, routes),
  };
}

export async function handleApiRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  ctx: ApiContext,
  routes: readonly ApiRouteDefinition[] = API_ROUTES
): Promise<boolean> {
  return dispatchApiRoute(
    req,
    res,
    url,
    ctx,
    ctx.rateLimiters ?? createApiRateLimiters(),
    routes
  );
}
