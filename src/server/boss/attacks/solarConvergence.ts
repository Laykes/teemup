import {
  BOSS_ATTACK_CONFIG,
  BOSS_CRATER_RADIUS,
} from '../../../shared/config.js';
import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { applyDamage } from '../../systems/combat.js';
import { computeBossParticipantScale } from '../scaling.js';
import type { BossAttackHandler } from '../types.js';

export const solarConvergenceAttack: BossAttackHandler = {
  id: 'SOLAR_CONVERGENCE',
  name: 'Solar Convergence',
  mechanicHint: 'STACK IN GOLD CIRCLE TO SPLIT DAMAGE!',
  cooldown: BOSS_ATTACK_CONFIG.solarConvergence.cooldown,
  telegraphDuration: BOSS_ATTACK_CONFIG.solarConvergence.telegraphSec,

  telegraph(world: GameWorld, boss: ServerEnemy): void {
    const cfg = BOSS_ATTACK_CONFIG.solarConvergence;
    const craterPlayers = world.playerSpatialHash
      .queryRadius(0, 0, BOSS_CRATER_RADIUS)
      .filter((p) => !p.dead);

    let cx = 0;
    let cy = 0;
    if (craterPlayers.length > 0) {
      const chosen =
        craterPlayers[Math.floor(world.random() * craterPlayers.length)];
      cx = chosen.x;
      cy = chosen.y;
    }

    world.bossState.attackTargetX = cx;
    world.bossState.attackTargetY = cy;
    world.bossState.attackPayload = { x: cx, y: cy, radius: cfg.radius };

    world.spawnZone({
      ownerId: boss.id,
      kind: 'BOSS_SOAK_ZONE',
      x: cx,
      y: cy,
      radius: cfg.radius,
      duration: cfg.telegraphSec,
      damage: 0,
      triggered: false,
    });
  },

  execute(world: GameWorld, boss: ServerEnemy): void {
    const cfg = BOSS_ATTACK_CONFIG.solarConvergence;
    const payload = world.bossState.attackPayload;
    const cx =
      typeof payload.x === 'number' ? payload.x : world.bossState.attackTargetX;
    const cy =
      typeof payload.y === 'number' ? payload.y : world.bossState.attackTargetY;
    const radius =
      typeof payload.radius === 'number' ? payload.radius : cfg.radius;

    const scaleMul = computeBossParticipantScale(
      boss.activeParticipants,
      world.bossConfig
    );

    const soakers = world.playerSpatialHash
      .queryRadius(cx, cy, radius)
      .filter(
        (p) =>
          !p.dead &&
          Math.hypot(p.x - cx, p.y - cy) <= radius + p.radius * 0.5
      );

    if (soakers.length > 0) {
      world.events.push({
        type: 'zone_detonate',
        kind: 'BOSS_SOAK_ZONE',
        x: cx,
        y: cy,
        radius,
      });

      const perPlayerDmg = Math.max(
        Math.round(cfg.minPerPlayerDamage * scaleMul),
        Math.round((cfg.totalSplitDamage * scaleMul) / soakers.length)
      );
      for (const p of soakers) {
        applyDamage(world, {
          sourceId: boss.id,
          targetId: p.id,
          amount: perPlayerDmg,
          kind: 'ZONE',
        });
      }
      return;
    }

    // Unsoaked failure: crater-wide backlash
    world.events.push({
      type: 'zone_detonate',
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_VOID_PULSE',
      x: 0,
      y: 0,
      radius: BOSS_CRATER_RADIUS,
    });

    const backlashDmg = Math.round(cfg.unsoakedBacklashDamage * scaleMul);
    const craterTargets = world.playerSpatialHash.queryRadius(
      0,
      0,
      BOSS_CRATER_RADIUS
    );
    for (const p of craterTargets) {
      if (p.dead || Math.hypot(p.x, p.y) > BOSS_CRATER_RADIUS) continue;
      applyDamage(world, {
        sourceId: boss.id,
        targetId: p.id,
        amount: backlashDmg,
        kind: 'ZONE',
      });
    }
  },
};
