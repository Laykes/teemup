import { exactPath, type ApiRouteDefinition } from '../router.js';

export const shopRoutes: readonly ApiRouteDefinition[] = [
  {
    method: 'POST',
    match: exactPath('/api/shop/buy'),
    auth: 'required',
    rateLimit: 'user',
    parseBody: true,
    handler: async ({ session, body, ctx }) => {
      const profile = await ctx.shopService.buyItem(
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
    handler: async ({ session, body, ctx }) => {
      const profile = await ctx.shopService.equipCosmetic(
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
];
