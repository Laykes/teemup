import { BOSS_ATTACK_CONFIG } from '../../../shared/config.js';
import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { computeBossParticipantScale } from '../scaling.js';
import type { BossAttackHandler } from '../types.js';

function spawnSectorParityWave(
  world: GameWorld,
  boss: ServerEnemy,
  originX: number,
  originY: number,
  baseAngle: number,
  parity: 0 | 1
): void {
  const cfg = BOSS_ATTACK_CONFIG.sectorSweep;
  const sliceArc = (Math.PI * 2) / cfg.sliceCount;
  const scaleMul = computeBossParticipantScale(
    boss.activeParticipants,
    world.bossConfig
  );
  const dmg = Math.round(cfg.damage * scaleMul);

  for (let i = parity; i < cfg.sliceCount; i += 2) {
    const a = baseAngle + i * sliceArc;
    world.spawnZone({
      ownerId: boss.id,
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_SECTOR_SWEEP',
      x: originX,
      y: originY,
      radius: cfg.radius,
      dirX: Math.cos(a),
      dirY: Math.sin(a),
      angleRad: sliceArc,
      duration: cfg.telegraphSec,
      damage: dmg,
      triggered: false,
    });
  }
}

export const sectorSweepAttack: BossAttackHandler = {
  id: 'SECTOR_SWEEP',
  name: 'Sector Sweep',
  mechanicHint: 'STEP ACROSS SLICE LINES!',
  cooldown: BOSS_ATTACK_CONFIG.sectorSweep.cooldown,
  telegraphDuration: BOSS_ATTACK_CONFIG.sectorSweep.castDuration,

  telegraph(world: GameWorld, boss: ServerEnemy): void {
    const cfg = BOSS_ATTACK_CONFIG.sectorSweep;
    const baseAngle = world.random() * Math.PI * 2;
    const originX = boss.x;
    const originY = boss.y;

    spawnSectorParityWave(world, boss, originX, originY, baseAngle, 0);

    world.bossState.scheduledActions.push({
      executeAt: world.time + cfg.wave2DelaySec,
      run: (w, b) =>
        spawnSectorParityWave(w, b, originX, originY, baseAngle, 1),
    });
  },

  execute(): void {
    // Sector slices auto-detonate via HAZARD_ZONE.onExpire
  },
};
