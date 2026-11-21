import { CONFIG_VERSION } from '../../../shared/config.js';
import { exactPath, type ApiRouteDefinition } from '../router.js';

export const systemRoutes: readonly ApiRouteDefinition[] = [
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
];
