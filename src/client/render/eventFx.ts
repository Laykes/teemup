import { MICRO_EVENT_META } from '../../shared/config.js';
import type {
  AbilityCastEvent,
  DamageEvent,
  DeathEvent,
  FlowOverdriveEvent,
  HealEvent,
  MicroEventWorldEvent,
  PerkFxEvent,
  PerkFxKind,
  ProjectileDestroyEvent,
  ProjectileKind,
  Role,
  WorldEvent,
  XpPickupEvent,
  ZoneDetonateEvent,
  ZoneVariant,
} from '../../shared/types.js';

export interface FloatingNumber {
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
  vy: number;
  ttl: number;
  maxTtl: number;
}

export type BurstKind =
  | 'SPIKED_THORNS'
  | 'EXPLOSIVE_STAR'
  | 'CRUSH_SLAM'
  | 'VOID_RIPPLE'
  | 'SHATTER_DEATH'
  | 'ENEMY_BURST';

export interface BurstWaveFx {
  kind: BurstKind;
  x: number;
  y: number;
  startRadius: number;
  maxRadius: number;
  color: string;
  accentColor: string;
  seed: number;
  ttl: number;
  maxTtl: number;
}

export type SlashKind =
  | 'MUZZLE_CHEVRON'
  | 'HEAL_SPARKLE'
  | 'DASH_RIFT'
  | 'EXECUTE_X'
  | 'HIT_TICK';

export interface SlashFx {
  kind: SlashKind;
  x: number;
  y: number;
  angle: number;
  size: number;
  color: string;
  ttl: number;
  maxTtl: number;
}

export type SparkShape = 'SHARD' | 'PLUS' | 'DIAMOND';

export interface SparkParticle {
  shape: SparkShape;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  ttl: number;
  maxTtl: number;
}

export interface BeamFx {
  kind: PerkFxKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  ttl: number;
  maxTtl: number;
  radius?: number;
  dirX?: number;
  dirY?: number;
  angleRad?: number;
  seed: number;
}

export interface TrailParticle {
  shape: 'CIRCLE' | 'DIAMOND' | 'STAR';
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  ttl: number;
  maxTtl: number;
}

export interface DashGhost {
  x: number;
  y: number;
  radius: number;
  angle: number;
  color: string;
  ttl: number;
  maxTtl: number;
}

export interface ActiveDashState {
  remaining: number;
  spawnAccum: number;
}

export interface FxBatch {
  floatingNumbers: FloatingNumber[];
  burstWaves: BurstWaveFx[];
  slashFx: SlashFx[];
  sparks: SparkParticle[];
  beams: BeamFx[];
  dashTriggers: Array<{ playerId: string; remaining: number; spawnAccum: number }>;
}

function emptyBatch(): FxBatch {
  return {
    floatingNumbers: [],
    burstWaves: [],
    slashFx: [],
    sparks: [],
    beams: [],
    dashTriggers: [],
  };
}

function createRadialSparks(
  x: number,
  y: number,
  count: number,
  speed: number,
  color: string,
  shape: SparkShape,
  size: number,
  rng: () => number
): SparkParticle[] {
  const base = rng() * Math.PI * 2;
  const out: SparkParticle[] = [];
  for (let i = 0; i < count; i++) {
    const a = base + (i * Math.PI * 2) / count + (rng() - 0.5) * 0.35;
    const spd = speed * (0.65 + rng() * 0.55);
    const maxTtl = 0.25 + rng() * 0.2;
    out.push({
      shape,
      x,
      y,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd,
      size: size * (0.75 + rng() * 0.5),
      color,
      ttl: maxTtl,
      maxTtl,
    });
  }
  return out;
}

const PROJECTILE_DESTROY_SPARK_SPECS: Record<
  ProjectileKind,
  { count: number; speed: number; color: string; shape: SparkShape; size: number }
> = {
  HEAL_BOLT: { count: 4, speed: 75, color: '#00ff88', shape: 'PLUS', size: 4.2 },
  DD_PLASMA: { count: 4, speed: 110, color: '#fb7185', shape: 'SHARD', size: 5 },
};

const ABILITY_CAST_MAPPERS: Partial<
  Record<`${Role}:${1 | 2}`, (ev: AbilityCastEvent, batch: FxBatch) => void>
> = {
  'DD:1': (ev, batch) => {
    batch.slashFx.push({
      kind: 'MUZZLE_CHEVRON',
      x: ev.x + ev.aimX * 22,
      y: ev.y + ev.aimY * 22,
      angle: Math.atan2(ev.aimY, ev.aimX),
      size: 13,
      color: '#ff2a55',
      ttl: 0.14,
      maxTtl: 0.14,
    });
  },
  'DD:2': (ev, batch) => {
    batch.slashFx.push({
      kind: 'DASH_RIFT',
      x: ev.x,
      y: ev.y,
      angle: Math.atan2(ev.aimY, ev.aimX),
      size: 28,
      color: '#e879f9',
      ttl: 0.28,
      maxTtl: 0.28,
    });
    batch.dashTriggers.push({
      playerId: ev.playerId,
      remaining: 0.24,
      spawnAccum: 0,
    });
  },
  'HEAL:1': (ev, batch) => {
    batch.slashFx.push({
      kind: 'HEAL_SPARKLE',
      x: ev.x + ev.aimX * 22,
      y: ev.y + ev.aimY * 22,
      angle: Math.atan2(ev.aimY, ev.aimX),
      size: 11,
      color: '#00ff88',
      ttl: 0.18,
      maxTtl: 0.18,
    });
  },
};

interface ZoneDetonateSpec {
  burstKind: BurstKind;
  startRadius: (radius: number) => number;
  color: string;
  accentColor: string;
  ttl: number;
  sparks?: { count: number; speed: number; color: string; shape: SparkShape; size: number };
}

const DEFAULT_ENEMY_BURST_SPEC: ZoneDetonateSpec = {
  burstKind: 'ENEMY_BURST',
  startRadius: () => 10,
  color: '#ff5722',
  accentColor: '#ff1e2d',
  ttl: 0.32,
  sparks: { count: 6, speed: 170, color: '#ff5722', shape: 'SHARD', size: 6 },
};

const SHADOW_MINE_DETONATE_SPEC: ZoneDetonateSpec = {
  burstKind: 'EXPLOSIVE_STAR',
  startRadius: () => 12,
  color: '#22d3ee',
  accentColor: '#a5f3fc',
  ttl: 0.36,
  sparks: { count: 10, speed: 240, color: '#67e8f9', shape: 'SHARD', size: 7 },
};

const SOAK_ZONE_DETONATE_SPEC: ZoneDetonateSpec = {
  burstKind: 'EXPLOSIVE_STAR',
  startRadius: () => 16,
  color: '#fbbf24',
  accentColor: '#fef08a',
  ttl: 0.42,
  sparks: { count: 14, speed: 240, color: '#fde047', shape: 'DIAMOND', size: 7 },
};

const ZONE_VARIANT_DETONATE_SPECS: Record<ZoneVariant, ZoneDetonateSpec> = {
  BOSS_HEAVY_CRUSH: {
    burstKind: 'CRUSH_SLAM',
    startRadius: () => 18,
    color: '#ff1e2d',
    accentColor: '#ff5722',
    ttl: 0.45,
    sparks: { count: 12, speed: 260, color: '#fca5a5', shape: 'SHARD', size: 8 },
  },
  BOSS_VOID_PULSE: {
    burstKind: 'VOID_RIPPLE',
    startRadius: (radius) => radius * 0.25,
    color: '#ff1e2d',
    accentColor: '#ff5722',
    ttl: 0.52,
  },
  BOSS_MICRO_AOE: {
    burstKind: 'ENEMY_BURST',
    startRadius: () => 8,
    color: '#ff5722',
    accentColor: '#ff1e2d',
    ttl: 0.28,
    sparks: { count: 6, speed: 180, color: '#ff8a65', shape: 'SHARD', size: 5.5 },
  },
  BOSS_RING_OUTER: {
    burstKind: 'VOID_RIPPLE',
    startRadius: (radius) => radius * 0.35,
    color: '#ff1e2d',
    accentColor: '#ff5722',
    ttl: 0.48,
  },
  BOSS_BEAM_LANE: {
    burstKind: 'ENEMY_BURST',
    startRadius: () => 14,
    color: '#ff1e2d',
    accentColor: '#ff8a65',
    ttl: 0.32,
  },
  BOSS_SECTOR_SWEEP: {
    burstKind: 'VOID_RIPPLE',
    startRadius: () => 22,
    color: '#ff1e2d',
    accentColor: '#ff5722',
    ttl: 0.4,
  },
  BOSS_SINGULARITY: {
    burstKind: 'CRUSH_SLAM',
    startRadius: () => 20,
    color: '#ff1e2d',
    accentColor: '#ff5722',
    ttl: 0.5,
    sparks: { count: 14, speed: 270, color: '#ff8a65', shape: 'SHARD', size: 8 },
  },
  BOSS_LABYRINTH_ARC: DEFAULT_ENEMY_BURST_SPEC,
  BOSS_LABYRINTH_WALL: DEFAULT_ENEMY_BURST_SPEC,
  BOSS_LABYRINTH_PULSE: {
    burstKind: 'VOID_RIPPLE',
    startRadius: (radius) => radius * 0.2,
    color: '#ff1e2d',
    accentColor: '#ff5722',
    ttl: 0.56,
  },
  ENEMY_CLEAVE: DEFAULT_ENEMY_BURST_SPEC,
  ENEMY_HAZARD: DEFAULT_ENEMY_BURST_SPEC,
};

export const PERK_FX_MAPPERS: Record<
  PerkFxKind,
  (ev: PerkFxEvent, batch: FxBatch, rng: () => number) => void
> = {
  AOE_SPLASH: (ev, batch, rng) => {
    batch.burstWaves.push({
      kind: 'EXPLOSIVE_STAR',
      x: ev.x,
      y: ev.y,
      startRadius: 10,
      maxRadius: ev.radius ?? 95,
      color: '#38bdf8',
      accentColor: '#bae6fd',
      seed: rng() * Math.PI * 2,
      ttl: 0.28,
      maxTtl: 0.28,
    });
    batch.sparks.push(
      ...createRadialSparks(ev.x, ev.y, 7, 190, '#7dd3fc', 'SHARD', 6, rng)
    );
  },

  THORNS_NOVA: (ev, batch, rng) => {
    batch.burstWaves.push({
      kind: 'SPIKED_THORNS',
      x: ev.x,
      y: ev.y,
      startRadius: 16,
      maxRadius: ev.radius ?? 190,
      color: '#00a8ff',
      accentColor: '#e0f2fe',
      seed: rng() * Math.PI * 2,
      ttl: 0.38,
      maxTtl: 0.38,
    });
    batch.sparks.push(
      ...createRadialSparks(ev.x, ev.y, 8, 220, '#bae6fd', 'DIAMOND', 5, rng)
    );
  },

  EXECUTE_CRIT: (ev, batch, rng) => {
    batch.slashFx.push({
      kind: 'EXECUTE_X',
      x: ev.x,
      y: ev.y,
      angle: rng() * 0.4 - 0.2,
      size: 26,
      color: '#ff2a55',
      ttl: 0.3,
      maxTtl: 0.3,
    });
    batch.floatingNumbers.push({
      x: ev.x + (rng() * 16 - 8),
      y: ev.y - 22,
      text: 'CRIT!',
      color: '#fde047',
      fontSize: 16,
      vy: -48,
      ttl: 0.85,
      maxTtl: 0.85,
    });
    batch.sparks.push(
      ...createRadialSparks(ev.x, ev.y, 5, 160, '#fde047', 'SHARD', 5, rng)
    );
  },

  CHAIN_LIGHTNING: (ev, batch, rng) => {
    const tx = ev.targetX ?? ev.x;
    const ty = ev.targetY ?? ev.y;
    batch.beams.push({
      kind: 'CHAIN_LIGHTNING',
      x1: ev.x,
      y1: ev.y,
      x2: tx,
      y2: ty,
      color: '#38bdf8',
      ttl: 0.24,
      maxTtl: 0.24,
      seed: rng() * 100,
    });
    batch.sparks.push(
      ...createRadialSparks(tx, ty, 3, 120, '#bae6fd', 'SHARD', 4, rng)
    );
  },

  OVERHEAL_BEAM: (ev, batch, rng) => {
    const tx = ev.targetX ?? ev.x;
    const ty = ev.targetY ?? ev.y;
    batch.beams.push({
      kind: 'OVERHEAL_BEAM',
      x1: ev.x,
      y1: ev.y,
      x2: tx,
      y2: ty,
      color: '#00ff88',
      ttl: 0.3,
      maxTtl: 0.3,
      seed: rng() * 100,
    });
    batch.slashFx.push({
      kind: 'HEAL_SPARKLE',
      x: tx,
      y: ty,
      angle: 0,
      size: 18,
      color: '#fde047',
      ttl: 0.26,
      maxTtl: 0.26,
    });
  },

  SEISMIC_CLEAVE: (ev, batch, rng) => {
    batch.beams.push({
      kind: 'SEISMIC_CLEAVE',
      x1: ev.x,
      y1: ev.y,
      x2: ev.x,
      y2: ev.y,
      color: '#00a8ff',
      ttl: 0.36,
      maxTtl: 0.36,
      radius: ev.radius ?? 290,
      dirX: ev.dirX ?? 1,
      dirY: ev.dirY ?? 0,
      angleRad: ev.angleRad ?? (Math.PI * 2) / 5,
      seed: rng() * 100,
    });
  },
};

type EventMapperMap = {
  [K in WorldEvent['type']]: (
    ev: Extract<WorldEvent, { type: K }>,
    batch: FxBatch,
    rng: () => number
  ) => void;
};

export const WORLD_EVENT_FX_MAPPERS: EventMapperMap = {
  damage(ev: DamageEvent, batch, rng) {
    const color = ev.absorbed > 0 ? '#00a8ff' : '#ff2a55';
    batch.floatingNumbers.push({
      x: ev.x + (rng() * 20 - 10),
      y: ev.y - 10,
      text: `-${Math.round(ev.amount)}`,
      color,
      fontSize: ev.isProc ? 12 : 14,
      vy: -35,
      ttl: 0.75,
      maxTtl: 0.75,
    });
    batch.slashFx.push({
      kind: 'HIT_TICK',
      x: ev.x + (rng() * 10 - 5),
      y: ev.y + (rng() * 10 - 5),
      angle: rng() * Math.PI,
      size: ev.isProc ? 8 : 11,
      color,
      ttl: 0.2,
      maxTtl: 0.2,
    });
  },

  heal(ev: HealEvent, batch, rng) {
    if (ev.effectiveHeal <= 0) return;
    batch.floatingNumbers.push({
      x: ev.x + (rng() * 20 - 10),
      y: ev.y - 10,
      text: `+${Math.round(ev.effectiveHeal)}`,
      color: '#00ff88',
      fontSize: 14,
      vy: -35,
      ttl: 0.8,
      maxTtl: 0.8,
    });
    batch.sparks.push({
      shape: 'PLUS',
      x: ev.x + (rng() * 18 - 9),
      y: ev.y - 6,
      vx: (rng() - 0.5) * 18,
      vy: -34 - rng() * 18,
      size: 5,
      color: '#00ff88',
      ttl: 0.45,
      maxTtl: 0.45,
    });
  },

  death(ev: DeathEvent, batch, rng) {
    batch.burstWaves.push({
      kind: 'SHATTER_DEATH',
      x: ev.x,
      y: ev.y,
      startRadius: 8,
      maxRadius: 52,
      color: '#ff2a55',
      accentColor: '#fda4af',
      seed: rng() * Math.PI * 2,
      ttl: 0.42,
      maxTtl: 0.42,
    });
    batch.sparks.push(
      ...createRadialSparks(ev.x, ev.y, 7, 130, '#ff2a55', 'DIAMOND', 5, rng)
    );
  },

  ability_cast(ev: AbilityCastEvent, batch) {
    const mapper = ABILITY_CAST_MAPPERS[`${ev.role}:${ev.slot}`];
    mapper?.(ev, batch);
  },

  projectile_spawn() {
    // Projectile bodies are rendered directly by EntityRenderer.
  },

  projectile_destroy(ev: ProjectileDestroyEvent, batch, rng) {
    const spec =
      PROJECTILE_DESTROY_SPARK_SPECS[ev.kind ?? 'DD_PLASMA'] ??
      PROJECTILE_DESTROY_SPARK_SPECS.DD_PLASMA;
    batch.sparks.push(
      ...createRadialSparks(
        ev.x,
        ev.y,
        spec.count,
        spec.speed,
        spec.color,
        spec.shape,
        spec.size,
        rng
      )
    );
  },

  zone_detonate(ev: ZoneDetonateEvent, batch, rng) {
    const spec =
      ev.kind === 'DD_SHADOW_MINE'
        ? SHADOW_MINE_DETONATE_SPEC
        : ev.kind === 'BOSS_SOAK_ZONE'
          ? SOAK_ZONE_DETONATE_SPEC
          : ev.variant
            ? ZONE_VARIANT_DETONATE_SPECS[ev.variant] ?? DEFAULT_ENEMY_BURST_SPEC
            : DEFAULT_ENEMY_BURST_SPEC;

    batch.burstWaves.push({
      kind: spec.burstKind,
      x: ev.x,
      y: ev.y,
      startRadius: spec.startRadius(ev.radius),
      maxRadius: ev.radius,
      color: spec.color,
      accentColor: spec.accentColor,
      seed: rng() * Math.PI * 2,
      ttl: spec.ttl,
      maxTtl: spec.ttl,
    });

    if (spec.sparks) {
      batch.sparks.push(
        ...createRadialSparks(
          ev.x,
          ev.y,
          spec.sparks.count,
          spec.sparks.speed,
          spec.sparks.color,
          spec.sparks.shape,
          spec.sparks.size,
          rng
        )
      );
    }
  },

  perk_fx(ev: PerkFxEvent, batch, rng) {
    PERK_FX_MAPPERS[ev.fxKind]?.(ev, batch, rng);
  },

  xp_pickup(ev: XpPickupEvent, batch, rng) {
    const color = ev.isCorpseOrb ? '#fbbf24' : '#38bdf8';
    batch.sparks.push(
      ...createRadialSparks(
        ev.x,
        ev.y,
        ev.isCorpseOrb ? 8 : 4,
        ev.isCorpseOrb ? 150 : 95,
        color,
        'DIAMOND',
        ev.isCorpseOrb ? 5.5 : 3.6,
        rng
      )
    );
    if (ev.isCorpseOrb) {
      batch.floatingNumbers.push({
        x: ev.x,
        y: ev.y - 16,
        text: `+${Math.round(ev.value)} XP`,
        color: '#fde047',
        fontSize: 15,
        vy: -42,
        ttl: 0.9,
        maxTtl: 0.9,
      });
    }
  },

  flow_overdrive(ev: FlowOverdriveEvent, batch, rng) {
    const primary = ev.isTrinity ? '#00ff88' : '#f59e0b';
    const accent = ev.isTrinity ? '#38bdf8' : '#fde047';
    batch.burstWaves.push({
      kind: 'EXPLOSIVE_STAR',
      x: ev.x,
      y: ev.y,
      startRadius: 18,
      maxRadius: ev.isTrinity ? 240 : 165,
      color: primary,
      accentColor: accent,
      seed: rng() * Math.PI * 2,
      ttl: ev.isTrinity ? 0.55 : 0.42,
      maxTtl: ev.isTrinity ? 0.55 : 0.42,
    });
    batch.sparks.push(
      ...createRadialSparks(
        ev.x,
        ev.y,
        ev.isTrinity ? 14 : 9,
        ev.isTrinity ? 260 : 210,
        accent,
        'DIAMOND',
        ev.isTrinity ? 6.5 : 5.2,
        rng
      )
    );
    batch.floatingNumbers.push({
      x: ev.x,
      y: ev.y - 34,
      text: ev.isTrinity ? '✦ TRINITY OVERDRIVE!' : '⚡ OVERDRIVE!',
      color: ev.isTrinity ? '#6ee7b7' : '#fde047',
      fontSize: ev.isTrinity ? 18 : 16,
      vy: -44,
      ttl: 1.15,
      maxTtl: 1.15,
    });
  },

  micro_event(ev: MicroEventWorldEvent, batch, rng) {
    const meta = MICRO_EVENT_META[ev.kind];
    if (ev.phase === 'STARTED') {
      batch.burstWaves.push({
        kind: 'EXPLOSIVE_STAR',
        x: ev.x,
        y: ev.y,
        startRadius: 24,
        maxRadius: Math.min(320, Math.max(180, ev.radius ?? 220)),
        color: meta.color,
        accentColor: meta.accentColor,
        seed: rng() * Math.PI * 2,
        ttl: 0.55,
        maxTtl: 0.55,
      });
      batch.sparks.push(
        ...createRadialSparks(ev.x, ev.y, 12, 240, meta.accentColor, 'DIAMOND', 6, rng)
      );
      batch.floatingNumbers.push({
        x: ev.x,
        y: ev.y - 42,
        text: `${meta.icon} ${meta.title}!`,
        color: meta.color,
        fontSize: 18,
        vy: -36,
        ttl: 1.4,
        maxTtl: 1.4,
      });
    } else if (ev.phase === 'COMPLETED') {
      batch.burstWaves.push({
        kind: 'EXPLOSIVE_STAR',
        x: ev.x,
        y: ev.y,
        startRadius: 26,
        maxRadius: ev.kind === 'OVERCHARGE_SHRINE' ? 420 : 280,
        color: '#fde047',
        accentColor: meta.color,
        seed: rng() * Math.PI * 2,
        ttl: 0.65,
        maxTtl: 0.65,
      });
      batch.sparks.push(
        ...createRadialSparks(ev.x, ev.y, 18, 290, '#fde047', 'DIAMOND', 6.8, rng)
      );
      batch.floatingNumbers.push({
        x: ev.x,
        y: ev.y - 44,
        text: ev.rewardText ?? `${meta.title} COMPLETE!`,
        color: '#fde047',
        fontSize: 18,
        vy: -40,
        ttl: 1.5,
        maxTtl: 1.5,
      });
    } else {
      batch.burstWaves.push({
        kind: 'VOID_RIPPLE',
        x: ev.x,
        y: ev.y,
        startRadius: 18,
        maxRadius: 190,
        color: '#94a3b8',
        accentColor: '#c084fc',
        seed: rng() * Math.PI * 2,
        ttl: 0.48,
        maxTtl: 0.48,
      });
      batch.floatingNumbers.push({
        x: ev.x,
        y: ev.y - 36,
        text: ev.rewardText ?? `${meta.title} ENDED`,
        color: '#cbd5e1',
        fontSize: 15,
        vy: -32,
        ttl: 1.2,
        maxTtl: 1.2,
      });
    }
  },
};

/** Converts a single authoritative `WorldEvent` into declarative client visual FX primitives. */
export function eventToFxSpecs(
  ev: WorldEvent,
  rng: () => number = Math.random
): FxBatch {
  const batch = emptyBatch();
  const mapper = WORLD_EVENT_FX_MAPPERS[ev.type] as (
    event: WorldEvent,
    out: FxBatch,
    random: () => number
  ) => void;
  mapper?.(ev, batch, rng);
  return batch;
}
