import { ServiceError } from '../../services/errors.js';
import { exactPath, type ApiRouteDefinition } from '../router.js';

export function isDevPaymentsEnabled(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return env.NODE_ENV !== 'production' && env.ENABLE_DEV_PAYMENTS === '1';
}

export const paymentRoutes: readonly ApiRouteDefinition[] = [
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
    handler: async ({ session, body, ctx }) => {
      const userId = String(body.userId || session?.profile.id || '');
      if (!userId) {
        throw new ServiceError('MISSING_USER_ID', 'userId required.', 400);
      }

      const gemsAmount = Number(body.gemsAmount ?? body.amount ?? 100);
      const eventId = String(
        body.eventId || `dev_${Date.now()}_${Math.random()}`
      );
      const result = await ctx.shopService.processPaymentWebhookStub({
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
