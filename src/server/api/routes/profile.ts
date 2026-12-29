import { computeAccountProgress } from '../../../shared/talents.js';
import { extractGuestToken } from '../../http/cookies.js';
import { toPublicProfile } from '../../services/storageRepository.js';
import { exactPath, type ApiRouteDefinition } from '../router.js';
import { isDevPaymentsEnabled } from './payments.js';

export const profileRoutes: readonly ApiRouteDefinition[] = [
  {
    method: 'GET',
    match: exactPath('/api/profile'),
    auth: 'optional',
    rateLimit: 'profile-ip',
    handler: async ({ req, session, ctx }) => {
      const seasonConfig = ctx.battlePassService.getSeasonConfig();
      const devPaymentsEnabled = isDevPaymentsEnabled();

      // Never accept guest tokens from URL query parameters and never issue Set-Cookie on GET.
      const { token: guestToken } = extractGuestToken(
        {
          cookieHeader: req.headers.cookie,
          headerToken: req.headers['x-guest-token'],
        },
        ['cookie', 'header']
      );

      const guestStatus = guestToken
        ? await ctx.guestProgressService.getGuestStatus(guestToken)
        : null;

      const authMeta = {
        email: session?.authUser.email ?? null,
        emailVerified: session?.authUser.emailVerified ?? false,
        username: session?.authUser.username ?? null,
        hasUsername: Boolean(session?.authUser.username),
        enabledSocialProviders: ctx.authService.getEnabledSocialProviders(),
      };

      if (session) {
        const seasonProgress = await ctx.battlePassService.getSeasonProgress(
          session.profile.id,
          seasonConfig.id
        );
        const accountProgress = computeAccountProgress(
          session.profile.globalXp ?? 0,
          session.profile.talentRanks
        );
        return {
          body: {
            authenticated: true,
            profile: toPublicProfile(session.profile),
            authMeta,
            accountProgress,
            seasonProgress,
            guestProgress: guestStatus,
            guest: guestStatus,
            seasonConfig,
            devPaymentsEnabled,
          },
        };
      }

      return {
        body: {
          authenticated: false,
          profile: null,
          authMeta,
          accountProgress: null,
          guestProgress: guestStatus,
          guest: guestStatus,
          seasonProgress: null,
          seasonConfig,
          devPaymentsEnabled,
        },
      };
    },
  },
];
