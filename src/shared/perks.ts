import { PERK_CONFIG } from './config.js';
import type { PerkDefinition, Role } from './types.js';

export const PERK_LIST: readonly PerkDefinition[] = [
  // DD
  {
    id: 'dd_aoe_splash',
    role: 'DD',
    rarity: 'EPIC',
    name: 'Explosive Rounds',
    description:
      'Normal attacks trigger a cyan plasma AoE shockwave on hit (35% + 20% area damage per stack).',
    maxStacks: 3,
    tags: ['aoe', 'damage', 'ability1'],
  },
  {
    id: 'dd_multishot',
    role: 'DD',
    rarity: 'EPIC',
    name: 'Split-Chamber',
    description:
      'Fires +2 additional projectiles per stack in a slight cone angle.',
    maxStacks: 3,
    tags: ['projectile', 'multishot', 'ability1'],
  },
  {
    id: 'dd_chain',
    role: 'DD',
    rarity: 'EPIC',
    name: 'Chain-Lightning',
    description:
      'Hits chain lightning to up to 2 (+1 per stack) nearby enemies.',
    maxStacks: 3,
    tags: ['chain', 'proc', 'damage'],
  },
  {
    id: 'dd_dash_reset',
    role: 'DD',
    rarity: 'EPIC',
    name: 'Afterburner-Dash',
    description:
      'Kills reduce Phase Dash cooldown by 1.0s and increase shadow mine size by +40%.',
    maxStacks: 3,
    tags: ['mobility', 'cooldown', 'ability2'],
  },
  {
    id: 'dd_execute',
    role: 'DD',
    rarity: 'EPIC',
    name: 'Apex Executioner',
    description:
      '+40% critical damage against enemies below 50% HP + red crit lightning.',
    maxStacks: 3,
    tags: ['crit', 'execute', 'damage'],
  },

  // HEAL
  {
    id: 'heal_hot_zone',
    role: 'HEAL',
    rarity: 'EPIC',
    name: 'Sanctuary Trail',
    description:
      'Each heal leaves a green HoT zone on the ground at the target location for 4.5s.',
    maxStacks: 3,
    tags: ['zone', 'hot', 'heal'],
  },
  {
    id: 'heal_overheal_beam',
    role: 'HEAL',
    rarity: 'EPIC',
    name: 'Blood-Priest Overheal',
    description:
      'Overhealing full HP allies fires a green retribution laser (120% as damage).',
    maxStacks: 3,
    tags: ['overheal', 'beam', 'damage'],
  },
  {
    id: 'heal_tether',
    role: 'HEAL',
    rarity: 'EPIC',
    name: 'Guardian Tether',
    description:
      'Tethers the healer to the nearest ally with a green beam, healing passively and sharing 40% of all healing.',
    maxStacks: 3,
    tags: ['tether', 'passive', 'heal'],
  },
  {
    id: 'heal_cdr_aura',
    role: 'HEAL',
    rarity: 'EPIC',
    name: 'Chrono-Infusion',
    description:
      'Healed allies gain +30% cooldown reduction and attack speed for 3s.',
    maxStacks: 3,
    tags: ['buff', 'cdr', 'haste'],
  },
  {
    id: 'heal_multibolt',
    role: 'HEAL',
    rarity: 'EPIC',
    name: 'Twin-Pulse',
    description:
      'Ability 1 fires 2 homing heal/damage bolts simultaneously that bounce once to the next target.',
    maxStacks: 3,
    tags: ['projectile', 'bounce', 'ability1'],
  },

  // TANK
  {
    id: 'tank_bloodlust',
    role: 'TANK',
    rarity: 'EPIC',
    name: 'Bloodlust',
    description:
      'Heals for 12% (+6% per stack) of damage dealt. Low HP increases attack speed & damage by up to +60%.',
    maxStacks: 3,
    tags: ['lifesteal', 'berserk', 'sustain'],
  },
  {
    id: 'tank_thorns',
    role: 'TANK',
    rarity: 'EPIC',
    name: 'Thorns Supernova',
    description:
      'Stores damage taken (up to 150% max HP) and reflects it as a blue shockwave every 2.5s.',
    maxStacks: 3,
    tags: ['reflect', 'aoe', 'defense'],
  },
  {
    id: 'tank_gravity_taunt',
    role: 'TANK',
    rarity: 'EPIC',
    name: 'Gravity Singularity',
    description:
      'Magnetic Taunt has +40% radius, double pull force and leaves a burning gravity field for 4s.',
    maxStacks: 3,
    tags: ['zone', 'control', 'ability2'],
  },
  {
    id: 'tank_colossus',
    role: 'TANK',
    rarity: 'EPIC',
    name: 'Titan Chassis',
    description:
      '+35% max HP, +15% blob size and +35% stronger shields.',
    maxStacks: 3,
    tags: ['vitality', 'shield', 'size'],
  },
  {
    id: 'tank_seismic',
    role: 'TANK',
    rarity: 'EPIC',
    name: 'Seismic Cleave',
    description:
      'Shockwave Cleave launches an earth fissure forward, briefly stunning and slowing enemies.',
    maxStacks: 3,
    tags: ['cc', 'stun', 'ability1'],
  },

  // GENERIC
  {
    id: 'gen_vitality',
    role: 'GENERIC',
    rarity: 'COMMON',
    name: 'Vitality Core',
    description: '+10% max HP per stack.',
    maxStacks: 5,
    tags: ['hp', 'defense'],
  },
  {
    id: 'gen_swift',
    role: 'GENERIC',
    rarity: 'COMMON',
    name: 'Thruster Jets',
    description: '+6% movement speed per stack.',
    maxStacks: 5,
    tags: ['speed', 'mobility'],
  },
  {
    id: 'gen_power',
    role: 'GENERIC',
    rarity: 'COMMON',
    name: 'Overcharged Reactor',
    description: '+8% damage and healing per stack.',
    maxStacks: 5,
    tags: ['damage', 'heal'],
  },
  {
    id: 'gen_haste',
    role: 'GENERIC',
    rarity: 'COMMON',
    name: 'Pace Setter',
    description: '+7% attack speed per stack.',
    maxStacks: 5,
    tags: ['attackspeed', 'haste'],
  },
  {
    id: 'gen_magnet',
    role: 'GENERIC',
    rarity: 'COMMON',
    name: 'Gravity Siphon',
    description: '+25% XP pickup radius per stack.',
    maxStacks: 4,
    tags: ['xp', 'magnet'],
  },
];

export const PERK_REGISTRY: Record<string, PerkDefinition> = Object.fromEntries(
  PERK_LIST.map((perk) => [perk.id, perk])
);

export function getPerksForRole(role: Role): PerkDefinition[] {
  return PERK_LIST.filter((p) => p.role === role || p.role === 'GENERIC');
}

export function rollPerkChoices(
  role: Role,
  currentPerks: Record<string, number>,
  rng: () => number = Math.random,
  count: number = PERK_CONFIG.draftChoicesCount
): PerkDefinition[] {
  const eligible = getPerksForRole(role).filter(
    (p) => (currentPerks[p.id] ?? 0) < p.maxStacks
  );

  const pool = [...eligible];
  const chosen: PerkDefinition[] = [];
  const targetCount = Math.min(count, pool.length);

  for (let i = 0; i < targetCount; i++) {
    let totalWeight = 0;
    for (const perk of pool) {
      totalWeight +=
        perk.role === role
          ? PERK_CONFIG.rolePerkWeight
          : PERK_CONFIG.genericPerkWeight;
    }

    if (totalWeight <= 0) break;

    const roll = rng() * totalWeight;
    let accumulated = 0;
    let selectedIdx = 0;

    for (let j = 0; j < pool.length; j++) {
      const weight =
        pool[j].role === role
          ? PERK_CONFIG.rolePerkWeight
          : PERK_CONFIG.genericPerkWeight;
      accumulated += weight;
      if (roll < accumulated || j === pool.length - 1) {
        selectedIdx = j;
        break;
      }
    }

    chosen.push(pool[selectedIdx]);
    pool.splice(selectedIdx, 1);
  }

  return chosen;
}

/**
 * Rolls a guaranteed EPIC (role-signature) perk draft without generic stat filler.
 * Falls back to remaining eligible generic perks only if fewer than `count` unmaxed epic perks exist.
 */
export function rollEpicPerkChoices(
  role: Role,
  currentPerks: Record<string, number>,
  rng: () => number = Math.random,
  count: number = PERK_CONFIG.draftChoicesCount
): PerkDefinition[] {
  const epicPool = getPerksForRole(role).filter(
    (p) => p.rarity === 'EPIC' && (currentPerks[p.id] ?? 0) < p.maxStacks
  );

  const chosen: PerkDefinition[] = [];
  const remainingEpic = [...epicPool];
  const epicTarget = Math.min(count, remainingEpic.length);

  for (let i = 0; i < epicTarget; i++) {
    const idx = Math.min(
      remainingEpic.length - 1,
      Math.floor(rng() * remainingEpic.length)
    );
    chosen.push(remainingEpic[idx]);
    remainingEpic.splice(idx, 1);
  }

  if (chosen.length < count) {
    const chosenIds = new Set(chosen.map((p) => p.id));
    const fallbackPool = getPerksForRole(role).filter(
      (p) => !chosenIds.has(p.id) && (currentPerks[p.id] ?? 0) < p.maxStacks
    );
    const needed = Math.min(count - chosen.length, fallbackPool.length);
    for (let i = 0; i < needed; i++) {
      const idx = Math.min(
        fallbackPool.length - 1,
        Math.floor(rng() * fallbackPool.length)
      );
      chosen.push(fallbackPool[idx]);
      fallbackPool.splice(idx, 1);
    }
  }

  return chosen;
}
