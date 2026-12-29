import { ServiceError } from '../../services/errors.js';
import { exactPath, type ApiRouteDefinition } from '../router.js';

export const talentRoutes: readonly ApiRouteDefinition[] = [
  {
    method: 'POST',
    match: exactPath('/api/talents/allocate'),
    auth: 'required',
    rateLimit: 'user',
    parseBody: true,
    handler: async ({ body, session, ctx }) => {
      if (!ctx.talentService) {
        throw new ServiceError(
          'TALENT_SERVICE_UNAVAILABLE',
          'Talent service is not configured.',
          503
        );
      }

      const talentId = typeof body.talentId === 'string' ? body.talentId.trim() : '';
      if (!talentId) {
        throw new ServiceError(
          'INVALID_TALENT_ID',
          'Missing or invalid talentId.',
          400
        );
      }

      const userId = session!.profile.id;
      const result = await ctx.talentService.allocateTalent(userId, talentId);
      ctx.roomManager?.updatePlayerTalents(userId, result.profile.talentRanks);

      return {
        body: {
          ok: true,
          profile: result.profile,
          accountProgress: result.accountProgress,
        },
      };
    },
  },
  {
    method: 'POST',
    match: exactPath('/api/talents/reset'),
    auth: 'required',
    rateLimit: 'user',
    parseBody: false,
    requireJsonContentType: false,
    handler: async ({ session, ctx }) => {
      if (!ctx.talentService) {
        throw new ServiceError(
          'TALENT_SERVICE_UNAVAILABLE',
          'Talent service is not configured.',
          503
        );
      }

      const userId = session!.profile.id;
      const result = await ctx.talentService.resetTalents(userId);
      ctx.roomManager?.updatePlayerTalents(userId, result.profile.talentRanks);

      return {
        body: {
          ok: true,
          profile: result.profile,
          accountProgress: result.accountProgress,
        },
      };
    },
  },
];
