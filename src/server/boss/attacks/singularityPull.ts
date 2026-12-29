import {
  BOSS_ATTACK_CONFIG,
  BOSS_CRATER_RADIUS,
  MAP_RADIUS,
} from '../../../shared/config.js';
import { clampToArena } from '../../../shared/sim/movement.js';
import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { computeBossParticipantScale } from '../scaling.js';
import type { BossAttackHandler } from '../types.js';

function applyGravityPullPulse(world: GameWorld, boss: ServerEnemy): void {
  const cfg = BOSS_ATTACK_CONFIG.singularityPull;
  const pullDist = cfg.pullSpeed * cfg.pullTickSec;
  let movedAny = false;

  const targets = world.playerSpatialHash.queryRadius(
    boss.x,
    boss.y,
    BOSS_CRATER_RADIUS
  );
  for (const p of targets) {
    if (p.dead) continue;
    const dx = boss.x - p.x;
    const dy = boss.y - p.y;
    const dist = Math.hypot(dx, dy);
    const minDist = boss.radius + p.radius + 12;
    if (dist <= minDist || dist <= 1e-4) continue;

    const step = Math.min(pullDist, dist - minDist);
    const clamped = clampToArena(
      p.x + (dx / dist) * step,
      p.y + (dy / dist) * step,
      p.radius,
      MAP_RADIUS
    );
    p.x = clamped.x;
    p.y = clamped.y;
    movedAny = true;
  }

  if (movedAny) {
    world.rebuildPlayerSpatialHash();
  }
}

export const singularityPullAttack: BossAttackHandler = {
  id: 'SINGULARITY_PULL',
  name: 'Singularity Pull',
  mechanicHint: 'FIGHT GRAVITY — ESCAPE CORE BLAST!',
  cooldown: BOSS_ATTACK_CONFIG.singularityPull.cooldown,
  telegraphDuration: BOSS_ATTACK_CONFIG.singularityPull.telegraphSec,

  telegraph(world: GameWorld, boss: ServerEnemy): void {
    const cfg = BOSS_ATTACK_CONFIG.singularityPull;
    const scaleMul = computeBossParticipantScale(
      boss.activeParticipants,
      world.bossConfig
    );
    const dmg = Math.round(cfg.damage * scaleMul);

    world.spawnZone({
      ownerId: boss.id,
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_SINGULARITY',
      x: boss.x,
      y: boss.y,
      radius: cfg.blastRadius,
      duration: cfg.telegraphSec,
      damage: dmg,
      triggered: false,
    });

    const pulseCount = Math.floor(cfg.pullDurationSec / cfg.pullTickSec);
    for (let i = 1; i <= pulseCount; i++) {
      world.bossState.scheduledActions.push({
        executeAt: world.time + i * cfg.pullTickSec,
        run: (w, b) => applyGravityPullPulse(w, b),
      });
    }
  },

  execute(): void {
    // Singularity core blast auto-detonates via HAZARD_ZONE.onExpire
  },
};
