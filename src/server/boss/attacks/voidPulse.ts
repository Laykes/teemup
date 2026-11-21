import { BOSS_CONFIG } from '../../../shared/config.js';
import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { applyDamage } from '../../systems/combat.js';
import { computeBossParticipantScale } from '../scaling.js';
import type { BossAttackHandler } from '../types.js';

export const voidPulseAttack: BossAttackHandler = {
  id: 'VOID_PULSE',
  name: 'Void Pulse',
  cooldown: BOSS_CONFIG.voidPulseCooldown,
  telegraphDuration: BOSS_CONFIG.voidPulseTelegraphSec,

  getCooldown(world: GameWorld): number {
    return world.bossConfig.voidPulseCooldown;
  },

  getTelegraphDuration(world: GameWorld): number {
    return world.bossConfig.voidPulseTelegraphSec;
  },

  telegraph(world: GameWorld, boss: ServerEnemy): void {
    world.spawnZone({
      ownerId: boss.id,
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_VOID_PULSE',
      x: 0,
      y: 0,
      radius: world.bossConfig.voidPulseRadius,
      duration: world.bossConfig.voidPulseTelegraphSec,
      damage: 0,
      triggered: false,
    });
  },

  execute(world: GameWorld, boss: ServerEnemy): void {
    const radius = world.bossConfig.voidPulseRadius;
    world.events.push({
      type: 'zone_detonate',
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_VOID_PULSE',
      x: 0,
      y: 0,
      radius,
    });

    const scaleMul = computeBossParticipantScale(
      boss.activeParticipants,
      world.bossConfig
    );
    const dmg = Math.round(world.bossConfig.voidPulseDamage * scaleMul);

    const targets = world.playerSpatialHash.queryRadius(0, 0, radius);
    for (const p of targets) {
      if (p.dead) continue;
      if (Math.hypot(p.x, p.y) <= radius) {
        applyDamage(world, {
          sourceId: boss.id,
          targetId: p.id,
          amount: dmg,
          kind: 'ZONE',
        });
      }
    }
  },
};
