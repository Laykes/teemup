import { PERK_CONFIG } from '../../shared/config.js';
import { PERK_REGISTRY } from '../../shared/perks.js';
import type { ServerPlayer } from '../entities.js';
import { choosePerk } from '../systems/perkSystem.js';

export function updateBotPerkDraft(
  bot: ServerPlayer,
  now: number,
  rng: () => number
): boolean {
  if (!bot.isBot || !bot.pendingDrafts || bot.pendingDrafts.length === 0) {
    return false;
  }

  if (bot.botChoosePerkAt <= 0) {
    bot.botChoosePerkAt = now + PERK_CONFIG.botChooseDelaySec;
  }

  if (now < bot.botChoosePerkAt) {
    return false;
  }

  const draft = bot.pendingDrafts[0].choices;
  let totalWeight = 0;
  for (const id of draft) {
    const def = PERK_REGISTRY[id];
    totalWeight +=
      def && def.role === bot.role
        ? PERK_CONFIG.rolePerkWeight
        : PERK_CONFIG.genericPerkWeight;
  }

  let pickedId = draft[0];
  if (totalWeight > 0) {
    const roll = rng() * totalWeight;
    let acc = 0;
    for (const id of draft) {
      const def = PERK_REGISTRY[id];
      acc +=
        def && def.role === bot.role
          ? PERK_CONFIG.rolePerkWeight
          : PERK_CONFIG.genericPerkWeight;
      if (roll < acc) {
        pickedId = id;
        break;
      }
    }
  }

  const chosen = choosePerk(bot, pickedId, rng);
  bot.botChoosePerkAt =
    bot.pendingDrafts.length > 0 ? now + PERK_CONFIG.botChooseDelaySec : 0;
  return chosen;
}
