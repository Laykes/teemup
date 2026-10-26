import { PERK_CONFIG } from './config.js';
import type { PerkDefinition, Role } from './types.js';

export const PERK_LIST: readonly PerkDefinition[] = [
  // DD
  {
    id: 'dd_aoe_splash',
    role: 'DD',
    name: 'Explosive Rounds',
    description:
      'Normale Attacken lösen beim Treffer eine rote AoE-Schockwelle aus (35% + 20% pro Stack Flächenschaden).',
    maxStacks: 3,
    tags: ['aoe', 'damage', 'ability1'],
  },
  {
    id: 'dd_multishot',
    role: 'DD',
    name: 'Split-Chamber',
    description:
      'Feuert +2 zusätzliche Projektile pro Stack in einem leichten Fächerwinkel.',
    maxStacks: 3,
    tags: ['projectile', 'multishot', 'ability1'],
  },
  {
    id: 'dd_chain',
    role: 'DD',
    name: 'Chain-Lightning',
    description:
      'Treffer lassen Blitze auf bis zu 2 (+1 pro Stack) nahe Gegner überspringen.',
    maxStacks: 3,
    tags: ['chain', 'proc', 'damage'],
  },
  {
    id: 'dd_dash_reset',
    role: 'DD',
    name: 'Afterburner-Dash',
    description:
      'Kills verkürzen den Cooldown von Phase-Dash um 1.0s und vergrößern die Schattenmine um +40%.',
    maxStacks: 3,
    tags: ['mobility', 'cooldown', 'ability2'],
  },
  {
    id: 'dd_execute',
    role: 'DD',
    name: 'Apex Executioner',
    description:
      '+40% kritischer Schaden gegen Gegner unter 50% HP + rote Krit-Blitze.',
    maxStacks: 3,
    tags: ['crit', 'execute', 'damage'],
  },

  // HEAL
  {
    id: 'heal_hot_zone',
    role: 'HEAL',
    name: 'Sanctuary Trail',
    description:
      'Jede Heilung hinterlässt am Zielort für 4.5s ein grünes HoT-Feld auf dem Boden.',
    maxStacks: 3,
    tags: ['zone', 'hot', 'heal'],
  },
  {
    id: 'heal_overheal_beam',
    role: 'HEAL',
    name: 'Blood-Priest Overheal',
    description:
      'Überheilung auf Verbündeten mit vollen HP feuert einen grünen Vergeltungs-Laser (120% als Schaden).',
    maxStacks: 3,
    tags: ['overheal', 'beam', 'damage'],
  },
  {
    id: 'heal_tether',
    role: 'HEAL',
    name: 'Guardian Tether',
    description:
      'Verbindet den Heiler per grünem Lichtstrahl mit dem nächsten Verbündeten, heilt passiv und teilt 40% aller Heilung.',
    maxStacks: 3,
    tags: ['tether', 'passive', 'heal'],
  },
  {
    id: 'heal_cdr_aura',
    role: 'HEAL',
    name: 'Chrono-Infusion',
    description:
      'Geheilte Verbündete erhalten +30% Cooldown-Reduktion und Feuerrate für 3s.',
    maxStacks: 3,
    tags: ['buff', 'cdr', 'haste'],
  },
  {
    id: 'heal_multibolt',
    role: 'HEAL',
    name: 'Twin-Pulse',
    description:
      'Ability 1 feuert 2 suchende Heil-/Schadens-Bolts gleichzeitig, die einmal zum nächsten Ziel abprallen.',
    maxStacks: 3,
    tags: ['projectile', 'bounce', 'ability1'],
  },

  // TANK
  {
    id: 'tank_bloodlust',
    role: 'TANK',
    name: 'Bloodlust',
    description:
      'Heilt bei jedem verursachten Schaden um 12% (+6% pro Stack). Niedrige HP erhöhen Attack-Speed & Schaden bis +60%.',
    maxStacks: 3,
    tags: ['lifesteal', 'berserk', 'sustain'],
  },
  {
    id: 'tank_thorns',
    role: 'TANK',
    name: 'Thorns Supernova',
    description:
      'Erlittener Schaden wird gespeichert (bis 150% Max-HP) und alle 2.5s als blaue Schockwelle reflektiert.',
    maxStacks: 3,
    tags: ['reflect', 'aoe', 'defense'],
  },
  {
    id: 'tank_gravity_taunt',
    role: 'TANK',
    name: 'Gravity Singularity',
    description:
      'Magnet-Spott hat +40% Radius, doppelte Zugkraft und hinterlässt für 4s ein brennendes Gravitationsfeld.',
    maxStacks: 3,
    tags: ['zone', 'control', 'ability2'],
  },
  {
    id: 'tank_colossus',
    role: 'TANK',
    name: 'Titan Chassis',
    description:
      '+35% maximale HP, +15% Blob-Größe und +35% stärkere Schilde.',
    maxStacks: 3,
    tags: ['vitality', 'shield', 'size'],
  },
  {
    id: 'tank_seismic',
    role: 'TANK',
    name: 'Seismic Cleave',
    description:
      'Schockwellen-Hieb sendet zusätzlich eine Erdspalte nach vorne, die Gegner kurz betäubt und verlangsamt.',
    maxStacks: 3,
    tags: ['cc', 'stun', 'ability1'],
  },

  // GENERIC
  {
    id: 'gen_vitality',
    role: 'GENERIC',
    name: 'Vitalitäts-Kern',
    description: '+10% maximale HP pro Stack.',
    maxStacks: 5,
    tags: ['hp', 'defense'],
  },
  {
    id: 'gen_swift',
    role: 'GENERIC',
    name: 'Schub-Düsen',
    description: '+6% Bewegungsgeschwindigkeit pro Stack.',
    maxStacks: 5,
    tags: ['speed', 'mobility'],
  },
  {
    id: 'gen_power',
    role: 'GENERIC',
    name: 'Überladener Reaktor',
    description: '+8% Schaden und Heilung pro Stack.',
    maxStacks: 5,
    tags: ['damage', 'heal'],
  },
  {
    id: 'gen_haste',
    role: 'GENERIC',
    name: 'Taktgeber',
    description: '+7% Angriffsgeschwindigkeit pro Stack.',
    maxStacks: 5,
    tags: ['attackspeed', 'haste'],
  },
  {
    id: 'gen_magnet',
    role: 'GENERIC',
    name: 'Gravitations-Greifer',
    description: '+25% XP-Sammelradius pro Stack.',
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
