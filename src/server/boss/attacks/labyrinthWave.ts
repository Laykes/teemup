import {
  BOSS_ATTACK_CONFIG,
  BOSS_CRATER_RADIUS,
} from '../../../shared/config.js';
import { normalizeAngleDiff } from '../../../shared/sim/zoneGeometry.js';
import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { applyDamage } from '../../systems/combat.js';
import { computeBossParticipantScale } from '../scaling.js';
import type { BossAttackHandler } from '../types.js';

interface LabyrinthLayout {
  safeX: number;
  safeY: number;
  safeRadius: number;
  rings: Array<{
    innerRadius: number;
    outerRadius: number;
    gapAngle: number;
    gapArc: number;
  }>;
  spokes: Array<{
    innerRadius: number;
    outerRadius: number;
    angle: number;
    halfWidth: number;
  }>;
}

function chooseSpokeAngle(
  random: () => number,
  forbiddenAngles: readonly number[],
  minClearanceRad = 0.75
): number {
  for (let attempt = 0; attempt < 24; attempt++) {
    const candidate = random() * Math.PI * 2;
    const ok = forbiddenAngles.every(
      (f) => normalizeAngleDiff(candidate, f) >= minClearanceRad
    );
    if (ok) return candidate;
  }
  return forbiddenAngles[0] + Math.PI;
}

function spawnLabyrinthWalls(
  world: GameWorld,
  boss: ServerEnemy,
  layout: LabyrinthLayout,
  options: {
    duration: number;
    damage: number;
    active: boolean;
    tickInterval?: number;
  }
): void {
  for (const ring of layout.rings) {
    world.spawnZone({
      ownerId: boss.id,
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_LABYRINTH_ARC',
      x: 0,
      y: 0,
      innerRadius: ring.innerRadius,
      radius: ring.outerRadius,
      dirX: Math.cos(ring.gapAngle),
      dirY: Math.sin(ring.gapAngle),
      angleRad: ring.gapArc,
      duration: options.duration,
      damage: options.damage,
      active: options.active,
      tickInterval: options.tickInterval,
      triggered: false,
    });
  }

  for (const spoke of layout.spokes) {
    world.spawnZone({
      ownerId: boss.id,
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_LABYRINTH_WALL',
      x: 0,
      y: 0,
      innerRadius: spoke.innerRadius,
      radius: spoke.outerRadius,
      halfWidth: spoke.halfWidth,
      dirX: Math.cos(spoke.angle),
      dirY: Math.sin(spoke.angle),
      duration: options.duration,
      damage: options.damage,
      active: options.active,
      tickInterval: options.tickInterval,
      triggered: false,
    });
  }
}

export const labyrinthWaveAttack: BossAttackHandler = {
  id: 'LABYRINTH_WAVE',
  name: 'Labyrinth Wave',
  mechanicHint: 'NAVIGATE MAZE TO GOLD SAFE ZONE!',
  cooldown: BOSS_ATTACK_CONFIG.labyrinthWave.cooldown,
  telegraphDuration: BOSS_ATTACK_CONFIG.labyrinthWave.telegraphDuration,

  telegraph(world: GameWorld, boss: ServerEnemy): void {
    const cfg = BOSS_ATTACK_CONFIG.labyrinthWave;
    const scaleMul = computeBossParticipantScale(
      boss.activeParticipants,
      world.bossConfig
    );

    const safeAngle = world.random() * Math.PI * 2;
    const safeX = Math.cos(safeAngle) * cfg.safePocketDist;
    const safeY = Math.sin(safeAngle) * cfg.safePocketDist;

    const sign1 = world.random() < 0.5 ? 1 : -1;
    const sign2 = world.random() < 0.5 ? 1 : -1;
    const sign3 = world.random() < 0.5 ? 1 : -1;

    const outerGate = safeAngle + sign1 * 0.55;
    const midGate = outerGate + sign2 * (1.35 + world.random() * 0.6);
    const innerGate = midGate + sign3 * (1.35 + world.random() * 0.6);

    const [r1, r2, r3] = cfg.ringOuterRadii;
    const [g1, g2, g3] = cfg.ringGapAnglesRad;

    const rings = [
      {
        innerRadius: r1 - cfg.wallThickness,
        outerRadius: r1,
        gapAngle: innerGate,
        gapArc: g1,
      },
      {
        innerRadius: r2 - cfg.wallThickness,
        outerRadius: r2,
        gapAngle: midGate,
        gapArc: g2,
      },
      {
        innerRadius: r3 - cfg.wallThickness,
        outerRadius: r3,
        gapAngle: outerGate,
        gapArc: g3,
      },
    ];

    const spoke1Angle = chooseSpokeAngle(
      () => world.random(),
      [innerGate, midGate, safeAngle],
      0.75
    );
    const spoke2Angle = chooseSpokeAngle(
      () => world.random(),
      [midGate, outerGate, safeAngle],
      0.75
    );

    const spokes = [
      {
        innerRadius: r1,
        outerRadius: r2 - cfg.wallThickness,
        angle: spoke1Angle,
        halfWidth: cfg.spokeHalfWidth,
      },
      {
        innerRadius: r2,
        outerRadius: r3 - cfg.wallThickness,
        angle: spoke2Angle,
        halfWidth: cfg.spokeHalfWidth,
      },
    ];

    const layout: LabyrinthLayout = {
      safeX,
      safeY,
      safeRadius: cfg.safePocketRadius,
      rings,
      spokes,
    };

    world.bossState.attackPayload = {
      safeX,
      safeY,
      safeRadius: cfg.safePocketRadius,
    };

    // Safe Sanctuary pocket
    world.spawnZone({
      ownerId: boss.id,
      kind: 'BOSS_SAFE_ZONE',
      x: safeX,
      y: safeY,
      radius: cfg.safePocketRadius,
      duration: cfg.telegraphDuration,
      damage: 0,
      triggered: false,
    });

    // Crater-wide purge telegraph (spares players inside BOSS_SAFE_ZONE)
    world.spawnZone({
      ownerId: boss.id,
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_LABYRINTH_PULSE',
      x: 0,
      y: 0,
      radius: BOSS_CRATER_RADIUS,
      duration: cfg.telegraphDuration,
      damage: 0,
      triggered: false,
    });

    // Phase A: Warning telegraph walls
    spawnLabyrinthWalls(world, boss, layout, {
      duration: cfg.wallWarmupSec,
      damage: 0,
      active: false,
    });

    // Phase B: Live ticking labyrinth barrier walls after warmup
    const activeDuration = Math.max(
      0.5,
      cfg.telegraphDuration - cfg.wallWarmupSec
    );
    const tickDamage = Math.round(cfg.wallTickDamage * scaleMul);
    world.bossState.scheduledActions.push({
      executeAt: world.time + cfg.wallWarmupSec,
      run: (w, b) => {
        spawnLabyrinthWalls(w, b, layout, {
          duration: activeDuration,
          damage: tickDamage,
          active: true,
          tickInterval: cfg.wallTickIntervalSec,
        });
      },
    });
  },

  execute(world: GameWorld, boss: ServerEnemy): void {
    const cfg = BOSS_ATTACK_CONFIG.labyrinthWave;
    const payload = world.bossState.attackPayload;
    const safeX = typeof payload.safeX === 'number' ? payload.safeX : 0;
    const safeY = typeof payload.safeY === 'number' ? payload.safeY : 0;
    const safeRadius =
      typeof payload.safeRadius === 'number'
        ? payload.safeRadius
        : cfg.safePocketRadius;

    world.events.push({
      type: 'zone_detonate',
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_LABYRINTH_PULSE',
      x: 0,
      y: 0,
      radius: BOSS_CRATER_RADIUS,
    });

    const scaleMul = computeBossParticipantScale(
      boss.activeParticipants,
      world.bossConfig
    );
    const dmg = Math.round(cfg.purgeDamage * scaleMul);

    const targets = world.playerSpatialHash.queryRadius(0, 0, BOSS_CRATER_RADIUS);
    for (const p of targets) {
      if (p.dead) continue;
      if (Math.hypot(p.x, p.y) > BOSS_CRATER_RADIUS) continue;
      const distToSafe = Math.hypot(p.x - safeX, p.y - safeY);
      if (distToSafe <= safeRadius + p.radius * 0.35) continue;

      applyDamage(world, {
        sourceId: boss.id,
        targetId: p.id,
        amount: dmg,
        kind: 'ZONE',
      });
    }
  },
};
