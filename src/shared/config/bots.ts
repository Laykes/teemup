import { AOI_RADIUS, TICK_RATE } from './core.js';

export const BOT_SCALING_WEIGHT = 1.0;

export const MIN_ARENA_POPULATION = 10;
export const SHOW_BOT_TAG = true;

export type BotDifficulty = 'EASY' | 'NORMAL' | 'HARD';

export interface BotDifficultyPreset {
  reactionDelayMinSec: number;
  reactionDelayMaxSec: number;
  aimSpreadBaseRad: number;
  aimSpreadPerDistRad: number;
  hesitationChance: number;
}

export const BOT_DIFFICULTY_PRESETS: Record<BotDifficulty, BotDifficultyPreset> = {
  EASY: {
    reactionDelayMinSec: 0.24,
    reactionDelayMaxSec: 0.35,
    aimSpreadBaseRad: 0.09,
    aimSpreadPerDistRad: 0.00022,
    hesitationChance: 0.08,
  },
  NORMAL: {
    reactionDelayMinSec: 0.15,
    reactionDelayMaxSec: 0.3,
    aimSpreadBaseRad: 0.04,
    aimSpreadPerDistRad: 0.00012,
    hesitationChance: 0.03,
  },
  HARD: {
    reactionDelayMinSec: 0.08,
    reactionDelayMaxSec: 0.16,
    aimSpreadBaseRad: 0.015,
    aimSpreadPerDistRad: 0.00005,
    hesitationChance: 0.005,
  },
};

export const BOT_CONFIG = {
  minArenaPopulation: MIN_ARENA_POPULATION,
  showBotTag: SHOW_BOT_TAG,
  decisionHz: 5,
  decisionIntervalTicks: Math.max(1, Math.round(TICK_RATE / 5)),
  difficulty: 'NORMAL' as BotDifficulty,
  reactionDelayMinSec: 0.15,
  reactionDelayMaxSec: 0.3,
  aimSpreadBaseRad: 0.04,
  aimSpreadPerDistRad: 0.00012,
  hesitationChance: 0.03,
  retreatHpRatio: 0.28,
  reengageHpRatio: 0.6,
  supportAllyHpRatio: 0.78,
  criticalAllyHpRatio: 0.45,
  overchargeGroupHpRatio: 0.82,
  buddyMaxBotsPerHuman: 2,
  buddyTargetDist: 170,
  buddyMaxDist: 420,
  buddyUnbindDist: 2200,
  afkTimeoutSec: 20.0,
  afkLeaveRadius: AOI_RADIUS + 150,
  squadSizeMax: 3,
  despawnCombatCooldownSec: 4.0,
  hazardSafetyMargin: 42,
  orbSearchRadius: 550,
  engageRadius: 780,
  separationRadius: 68,
  ddPreferredRange: 260,
  ddMinRange: 150,
  healPreferredRange: 220,
  healMinRange: 130,
  tankInterceptDist: 65,
  maxTickBudgetMs: 2.0,
  presets: BOT_DIFFICULTY_PRESETS,
};
