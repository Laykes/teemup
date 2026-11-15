import { BOSS_CONFIG } from '../../../shared/config.js';
import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { applyDamage } from '../../systems/combat.js';
import type { BossAttackHandler } from '../types.js';

export const voidPulseAttack: BossAttackHandler = {
  id: 'VOID_PULSE',
  name: 'Void Pulse',
  cooldown: BOSS_CONFIG.voidPulseCooldown,
  telegraphDuration: BOSS_CONFIG.voidPulseTelegraphSec,

  telegraph(world: GameWorld, boss: ServerEnemy): void {
    world.spawnZone({
      ownerId: boss.id,
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_VOID_PULSE',
      x: 0,
      y: 0,
      radius: BOSS_CONFIG.voidPulseRadius,
      duration: BOSS_CONFIG.voidPulseTelegraphSec,
      damage: 0,
      triggered: false,
    });
  },

  execute(world: GameWorld, boss: ServerEnemy): void {
    world.events.push({
      type: 'zone_detonate',
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_VOID_PULSE',
      x: 0,
      y: 0,
      radius: BOSS_CONFIG.voidPulseRadius,
    });
    const scaleMul =
      1 + Math.max(0, boss.activeParticipants - 1) * BOSS_CONFIG.perParticipantScale;
    const dmg = Math.round(BOSS_CONFIG.voidPulseDamage * scaleMul);

    const targets = world.playerSpatialHash.queryRadius(
      0,
      0,
      BOSS_CONFIG.voidPulseRadius
    );
    for (const p of targets) {
      if (p.dead) continue;
      if (Math.hypot(p.x, p.y) <= BOSS_CONFIG.voidPulseRadius) {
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

