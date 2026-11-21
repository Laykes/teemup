import { ServiceError } from '../../services/errors.js';
import { exactPath, type ApiRouteDefinition } from '../router.js';

export const battlePassRoutes: readonly ApiRouteDefinition[] = [
  {
    method: 'POST',
    match: exactPath('/api/battlepass/upgrade'),
    auth: 'required',
    rateLimit: 'user',
    parseBody: true,
    handler: async ({ session, ctx }) => {
      const result = await ctx.battlePassService.upgradeToPremiumPass(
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
    handler: async ({ session, body, ctx }) => {
      const tier = Number(body.tier);
      if (body.track !== 'FREE' && body.track !== 'PREMIUM') {
        throw new ServiceError(
          'INVALID_TRACK',
          'Invalid battle pass track. Expected FREE or PREMIUM.',
          400
        );
      }

      const result = await ctx.battlePassService.claimTierReward(
        session!.profile.id,
        tier,
        body.track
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
];
