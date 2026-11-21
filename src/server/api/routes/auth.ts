import { clearGuestCookie, extractGuestToken } from '../../http/cookies.js';
import { exactPath, type ApiRouteDefinition } from '../router.js';

export const RATE_LIMITED_AUTH_PATHS: ReadonlySet<string> = new Set([
  '/api/auth/sign-in/email',
  '/api/auth/sign-in/username',
  '/api/auth/sign-in/social',
  '/api/auth/sign-up/email',
  '/api/auth/request-password-reset',
  '/api/auth/send-verification-email',
  '/api/auth/reset-password',
  '/api/auth/change-password',
  '/api/auth/change-email',
  '/api/auth/delete-user',
  '/api/auth/is-username-available',
]);

export const authRoutes: readonly ApiRouteDefinition[] = [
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

      const result = await ctx.guestProgressService.claimGuestProgress(
        session!.profile.id,
        guestToken
      );

      ctx.onGuestClaimed?.(result.guestTokenHash, session!.profile.id);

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
      pathname !== '/api/auth/claim-guest' &&
      (pathname === '/api/auth' || pathname.startsWith('/api/auth/')),
    auth: 'none',
    rateLimit: 'auth-ip',
    rateLimitPaths: RATE_LIMITED_AUTH_PATHS,
    handler: async ({ req, res, ctx }) => {
      await ctx.authService.handleHttpAuthRequest(req, res);
    },
  },
];
