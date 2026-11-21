import { BOSS_CONFIG } from '../../../shared/config.js';
import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { applyDamage } from '../../systems/combat.js';
import { selectTarget } from '../../systems/threatSystem.js';
import { computeBossParticipantScale } from '../scaling.js';
import type { BossAttackHandler } from '../types.js';

export const heavyCrushAttack: BossAttackHandler = {
  id: 'HEAVY_CRUSH',
  name: 'Heavy Crush',
  cooldown: BOSS_CONFIG.heavyCrushCooldown,
  telegraphDuration: BOSS_CONFIG.heavyCrushTelegraphSec,

  getCooldown(world: GameWorld): number {
    return world.bossConfig.heavyCrushCooldown;
  },

  getTelegraphDuration(world: GameWorld): number {
    return world.bossConfig.heavyCrushTelegraphSec;
  },

  canStart(world: GameWorld, boss: ServerEnemy): boolean {
    return selectTarget(boss, world.players, world.playerSpatialHash) !== null;
  },

  telegraph(world: GameWorld, boss: ServerEnemy): void {
    const target = selectTarget(boss, world.players, world.playerSpatialHash);
    const targetX = target ? target.x : boss.x;
    const targetY = target ? target.y : boss.y;
    const targetId = target ? target.id : null;

    world.bossState.attackTargetX = targetX;
    world.bossState.attackTargetY = targetY;
    world.bossState.attackTargetPlayerId = targetId;

    world.spawnZone({
      ownerId: boss.id,
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_HEAVY_CRUSH',
      x: targetX,
      y: targetY,
      radius: world.bossConfig.heavyCrushRadius,
      duration: world.bossConfig.heavyCrushTelegraphSec,
      damage: 0,
      triggered: false,
    });
  },

  execute(world: GameWorld, boss: ServerEnemy): void {
    let cx = world.bossState.attackTargetX;
    let cy = world.bossState.attackTargetY;

    if (!world.bossState.attackTargetPlayerId) {
      const target = selectTarget(boss, world.players, world.playerSpatialHash);
      if (target) {
        cx = target.x;
        cy = target.y;
      } else {
        cx = boss.x;
        cy = boss.y;
      }
    }

    const radius = world.bossConfig.heavyCrushRadius;
    world.events.push({
      type: 'zone_detonate',
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_HEAVY_CRUSH',
      x: cx,
      y: cy,
      radius,
    });

    const scaleMul = computeBossParticipantScale(
      boss.activeParticipants,
      world.bossConfig
    );
    const dmg = Math.round(world.bossConfig.heavyCrushDamage * scaleMul);

    const targets = world.playerSpatialHash.queryRadius(cx, cy, radius);
    for (const p of targets) {
      if (p.dead) continue;
      applyDamage(world, {
        sourceId: boss.id,
        targetId: p.id,
        amount: dmg,
        kind: 'ZONE',
      });
    }
  },
};
