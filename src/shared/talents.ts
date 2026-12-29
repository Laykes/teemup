export type TalentBranch = 'COMBAT' | 'FORTITUDE' | 'UTILITY';
export type TalentTier = 1 | 2 | 3;

export interface TalentRequirement {
  talentId: string;
  minRank: number;
}

export interface TalentDefinition {
  id: string;
  branch: TalentBranch;
  tier: TalentTier;
  column: 0 | 1;
  name: string;
  icon: string;
  description: string;
  maxRank: number;
  requires: readonly TalentRequirement[];
  isKeystone?: boolean;
}

export type TalentRanks = Record<string, number>;

export interface AccountProgressSummary {
  globalXp: number;
  level: number;
  maxLevel: number;
  currentLevelXp: number;
  nextLevelXp: number;
  totalPoints: number;
  spentPoints: number;
  availablePoints: number;
}

export const GLOBAL_XP_CONFIG = {
  maxLevel: 30,
  starterPointsAtLevel1: 1,
  orbXpConversionRatio: 0.25,
  microEventBonus: 60,
  bossKillBonus: 350,
  flushIntervalSec: 15,
} as const;

export const TALENT_BRANCH_ORDER: readonly TalentBranch[] = [
  'COMBAT',
  'FORTITUDE',
  'UTILITY',
] as const;

export const TALENT_BRANCH_META: Record<
  TalentBranch,
  {
    label: string;
    subtitle: string;
    color: string;
    accentBg: string;
    borderColor: string;
  }
> = {
  COMBAT: {
    label: 'Combat',
    subtitle: 'Damage, crits & kill chains',
    color: '#f43f5e',
    accentBg: 'rgba(244, 63, 94, 0.14)',
    borderColor: 'rgba(244, 63, 94, 0.45)',
  },
  FORTITUDE: {
    label: 'Fortitude',
    subtitle: 'Vitality, regen & barriers',
    color: '#10b981',
    accentBg: 'rgba(16, 185, 129, 0.14)',
    borderColor: 'rgba(16, 185, 129, 0.45)',
  },
  UTILITY: {
    label: 'Utility',
    subtitle: 'Speed, XP & flow mastery',
    color: '#38bdf8',
    accentBg: 'rgba(56, 189, 248, 0.14)',
    borderColor: 'rgba(56, 189, 248, 0.45)',
  },
};

export const TALENT_LIST: readonly TalentDefinition[] = [
  // COMBAT
  {
    id: 'combat_power',
    branch: 'COMBAT',
    tier: 1,
    column: 0,
    name: 'Kinetic Overclock',
    icon: '⚔️',
    description: '+4% Damage per rank',
    maxRank: 3,
    requires: [],
  },
  {
    id: 'combat_haste',
    branch: 'COMBAT',
    tier: 2,
    column: 0,
    name: 'Trigger Discipline',
    icon: '⚡',
    description: '+4% Attack Speed & -3% Cooldowns per rank',
    maxRank: 3,
    requires: [{ talentId: 'combat_power', minRank: 1 }],
  },
  {
    id: 'combat_crit',
    branch: 'COMBAT',
    tier: 2,
    column: 1,
    name: 'Execution Protocol',
    icon: '🎯',
    description:
      '+8% chance per rank on direct ability hits to Critical Strike for +50% bonus damage',
    maxRank: 3,
    requires: [{ talentId: 'combat_power', minRank: 1 }],
  },
  {
    id: 'combat_kill_frenzy',
    branch: 'COMBAT',
    tier: 3,
    column: 0,
    name: 'Bloodrush Surge',
    icon: '🔥',
    description: 'Kills grant HASTE (+20% move & attack speed) for 2.5s',
    maxRank: 1,
    requires: [{ talentId: 'combat_haste', minRank: 2 }],
    isKeystone: true,
  },
  {
    id: 'combat_nova',
    branch: 'COMBAT',
    tier: 3,
    column: 1,
    name: 'Volatile Detonation',
    icon: '💥',
    description:
      'Every 5th kill unleashes a shockwave dealing 60% ability damage in 135 radius',
    maxRank: 1,
    requires: [{ talentId: 'combat_crit', minRank: 2 }],
    isKeystone: true,
  },

  // FORTITUDE
  {
    id: 'fort_vitality',
    branch: 'FORTITUDE',
    tier: 1,
    column: 0,
    name: 'Reinforced Core',
    icon: '❤️',
    description: '+6% Max HP per rank',
    maxRank: 3,
    requires: [],
  },
  {
    id: 'fort_mending',
    branch: 'FORTITUDE',
    tier: 2,
    column: 0,
    name: 'Nano-Regeneration',
    icon: '💚',
    description: 'Passively regenerate 1.2% Max HP per second per rank',
    maxRank: 3,
    requires: [{ talentId: 'fort_vitality', minRank: 1 }],
  },
  {
    id: 'fort_aegis',
    branch: 'FORTITUDE',
    tier: 2,
    column: 1,
    name: 'Aegis Capacitors',
    icon: '🛡️',
    description: '+8% Healing & Shield power per rank',
    maxRank: 3,
    requires: [{ talentId: 'fort_vitality', minRank: 1 }],
  },
  {
    id: 'fort_second_wind',
    branch: 'FORTITUDE',
    tier: 3,
    column: 0,
    name: 'Emergency Aegis',
    icon: '💠',
    description:
      'Dropping below 35% HP triggers a 30% Max HP Shield for 4s (25s cooldown)',
    maxRank: 1,
    requires: [{ talentId: 'fort_mending', minRank: 2 }],
    isKeystone: true,
  },
  {
    id: 'fort_spawn_shield',
    branch: 'FORTITUDE',
    tier: 3,
    column: 1,
    name: 'Vanguard Drop-Shield',
    icon: '🔰',
    description:
      'Start runs & respawns with a 25% Max HP barrier (10s) and -20% respawn time',
    maxRank: 1,
    requires: [{ talentId: 'fort_aegis', minRank: 2 }],
    isKeystone: true,
  },

  // UTILITY
  {
    id: 'util_swiftness',
    branch: 'UTILITY',
    tier: 1,
    column: 0,
    name: 'Thruster Calibration',
    icon: '💨',
    description: '+4% Move Speed & +15% XP Magnet radius per rank',
    maxRank: 3,
    requires: [],
  },
  {
    id: 'util_scholar',
    branch: 'UTILITY',
    tier: 2,
    column: 0,
    name: 'Tactical Insight',
    icon: '📘',
    description: '+8% In-Run XP gained per rank',
    maxRank: 3,
    requires: [{ talentId: 'util_swiftness', minRank: 1 }],
  },
  {
    id: 'util_flow',
    branch: 'UTILITY',
    tier: 2,
    column: 1,
    name: 'Synergy Conduit',
    icon: '🌀',
    description:
      '+10% Global Account XP earned & +15% Flow Chain duration per rank',
    maxRank: 3,
    requires: [{ talentId: 'util_swiftness', minRank: 1 }],
  },
  {
    id: 'util_headstart',
    branch: 'UTILITY',
    tier: 3,
    column: 0,
    name: "Veteran's Edge",
    icon: '🎴',
    description:
      'Start every run with 1 bonus Perk Draft immediately available at Level 1',
    maxRank: 1,
    requires: [{ talentId: 'util_scholar', minRank: 2 }],
    isKeystone: true,
  },
  {
    id: 'util_overdrive_shield',
    branch: 'UTILITY',
    tier: 3,
    column: 1,
    name: 'Overdrive Resonator',
    icon: '✨',
    description:
      'Flow Overdrive restores 25% Max HP, grants a 20% Max HP Shield (5s), and cuts Ability 2 cooldown by 30%',
    maxRank: 1,
    requires: [{ talentId: 'util_flow', minRank: 2 }],
    isKeystone: true,
  },
] as const;

export const TALENT_REGISTRY: Readonly<Record<string, TalentDefinition>> =
  Object.fromEntries(TALENT_LIST.map((t) => [t.id, t]));

// Precomputed cumulative XP thresholds for account levels 1..maxLevel (1-indexed via level - 1)
const LEVEL_XP_THRESHOLDS: readonly number[] = (() => {
  const thresholds: number[] = [0]; // Level 1 starts at 0 XP
  let total = 0;
  for (let level = 1; level < GLOBAL_XP_CONFIG.maxLevel; level++) {
    const step = Math.round(
      200 + 80 * (level - 1) + 20 * (level - 1) * (level - 1)
    );
    total += step;
    thresholds.push(total);
  }
  return thresholds;
})();

export function globalXpForAccountLevel(level: number): number {
  const clamped = Math.max(
    1,
    Math.min(GLOBAL_XP_CONFIG.maxLevel, Math.floor(level))
  );
  return LEVEL_XP_THRESHOLDS[clamped - 1];
}

export function accountLevelFromGlobalXp(globalXp: number): number {
  const safeXp = Number.isFinite(globalXp) ? Math.max(0, globalXp) : 0;
  let level = 1;
  while (
    level < GLOBAL_XP_CONFIG.maxLevel &&
    safeXp >= LEVEL_XP_THRESHOLDS[level]
  ) {
    level++;
  }
  return level;
}

export function totalTalentPointsForLevel(level: number): number {
  const clamped = Math.max(
    1,
    Math.min(GLOBAL_XP_CONFIG.maxLevel, Math.floor(level))
  );
  return GLOBAL_XP_CONFIG.starterPointsAtLevel1 + (clamped - 1);
}

export function sanitizeTalentRanks(raw: unknown): TalentRanks {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }
  const clean: TalentRanks = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const def = TALENT_REGISTRY[id];
    if (!def) continue;
    const rank = typeof value === 'number' ? Math.floor(value) : Number.NaN;
    if (!Number.isFinite(rank) || rank <= 0) continue;
    clean[id] = Math.min(def.maxRank, rank);
  }
  return clean;
}

export function countSpentTalentPoints(ranks: TalentRanks | undefined): number {
  if (!ranks) return 0;
  let total = 0;
  for (const [id, rank] of Object.entries(ranks)) {
    const def = TALENT_REGISTRY[id];
    if (!def || !Number.isFinite(rank) || rank <= 0) continue;
    total += Math.min(def.maxRank, Math.floor(rank));
  }
  return total;
}

export function computeAccountProgress(
  globalXp: number,
  talentRanks: TalentRanks | undefined
): AccountProgressSummary {
  const safeXp = Number.isFinite(globalXp) ? Math.max(0, Math.floor(globalXp)) : 0;
  const level = accountLevelFromGlobalXp(safeXp);
  const maxLevel = GLOBAL_XP_CONFIG.maxLevel;
  const currentLevelXp = globalXpForAccountLevel(level);
  const nextLevelXp =
    level >= maxLevel ? currentLevelXp : globalXpForAccountLevel(level + 1);
  const totalPoints = totalTalentPointsForLevel(level);
  const spentPoints = countSpentTalentPoints(talentRanks);
  const availablePoints = Math.max(0, totalPoints - spentPoints);

  return {
    globalXp: safeXp,
    level,
    maxLevel,
    currentLevelXp,
    nextLevelXp,
    totalPoints,
    spentPoints,
    availablePoints,
  };
}

export interface TalentAllocationCheck {
  ok: boolean;
  code?:
    | 'TALENT_NOT_FOUND'
    | 'TALENT_MAXED'
    | 'INSUFFICIENT_TALENT_POINTS'
    | 'PREREQUISITE_NOT_MET';
  reason?: string;
}

export function canAllocateTalent(
  talentId: string,
  ranks: TalentRanks | undefined,
  globalXp: number
): TalentAllocationCheck {
  const def = TALENT_REGISTRY[talentId];
  if (!def) {
    return {
      ok: false,
      code: 'TALENT_NOT_FOUND',
      reason: `Talent '${talentId}' does not exist.`,
    };
  }

  const currentRank = Math.max(0, Math.floor(ranks?.[talentId] ?? 0));
  if (currentRank >= def.maxRank) {
    return {
      ok: false,
      code: 'TALENT_MAXED',
      reason: `${def.name} is already at max rank.`,
    };
  }

  for (const req of def.requires) {
    const reqRank = Math.max(0, Math.floor(ranks?.[req.talentId] ?? 0));
    if (reqRank < req.minRank) {
      const reqDef = TALENT_REGISTRY[req.talentId];
      const reqName = reqDef ? reqDef.name : req.talentId;
      return {
        ok: false,
        code: 'PREREQUISITE_NOT_MET',
        reason: `Requires ${reqName} (${req.minRank}).`,
      };
    }
  }

  const progress = computeAccountProgress(globalXp, ranks);
  if (progress.availablePoints <= 0) {
    return {
      ok: false,
      code: 'INSUFFICIENT_TALENT_POINTS',
      reason: 'Not enough Talent Points available.',
    };
  }

  return { ok: true };
}

export function validateTalentTreeCatalog(
  talents: readonly TalentDefinition[] = TALENT_LIST
): void {
  const seenIds = new Set<string>();
  const byId = new Map<string, TalentDefinition>();

  for (const t of talents) {
    if (seenIds.has(t.id)) {
      throw new Error(`Duplicate talent id: ${t.id}`);
    }
    if (!Number.isInteger(t.maxRank) || t.maxRank <= 0) {
      throw new Error(`Talent ${t.id} must have a positive integer maxRank.`);
    }
    seenIds.add(t.id);
    byId.set(t.id, t);
  }

  for (const t of talents) {
    for (const req of t.requires) {
      const reqDef = byId.get(req.talentId);
      if (!reqDef) {
        throw new Error(
          `Talent ${t.id} references unknown prerequisite ${req.talentId}.`
        );
      }
      if (req.minRank <= 0 || req.minRank > reqDef.maxRank) {
        throw new Error(
          `Talent ${t.id} has invalid prerequisite rank ${req.minRank} for ${req.talentId} (max ${reqDef.maxRank}).`
        );
      }
      if (reqDef.tier >= t.tier) {
        throw new Error(
          `Talent ${t.id} (tier ${t.tier}) must require a lower-tier talent than ${req.talentId} (tier ${reqDef.tier}).`
        );
      }
    }
  }
}

validateTalentTreeCatalog();
