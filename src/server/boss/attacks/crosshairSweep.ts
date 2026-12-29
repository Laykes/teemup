import { BOSS_ATTACK_CONFIG } from '../../../shared/config.js';
import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { computeBossParticipantScale } from '../scaling.js';
import type { BossAttackHandler } from '../types.js';

function spawnCrosshairStep(
  world: GameWorld,
  boss: ServerEnemy,
  angleOffset: number
): void {
  const cfg = BOSS_ATTACK_CONFIG.crosshairSweep;
  const scaleMul = computeBossParticipantScale(
    boss.activeParticipants,
    world.bossConfig
  );
  const dmg = Math.round(cfg.damage * scaleMul);

  for (let i = 0; i < cfg.armCount; i++) {
    const a = angleOffset + (i * Math.PI * 2) / cfg.armCount;
    world.spawnZone({
      ownerId: boss.id,
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_BEAM_LANE',
      x: boss.x,
      y: boss.y,
      innerRadius: boss.radius * 0.6,
      radius: cfg.beamLength,
      halfWidth: cfg.halfWidth,
      dirX: Math.cos(a),
      dirY: Math.sin(a),
      duration: cfg.telegraphSec,
      damage: dmg,
      triggered: false,
    });
  }
}

export const crosshairSweepAttack: BossAttackHandler = {
  id: 'CROSSHAIR_SWEEP',
  name: 'Crosshair Sweep',
  mechanicHint: 'ROTATE BETWEEN LASER LANES!',
  cooldown: BOSS_ATTACK_CONFIG.crosshairSweep.cooldown,
  telegraphDuration: BOSS_ATTACK_CONFIG.crosshairSweep.castDuration,

  telegraph(world: GameWorld, boss: ServerEnemy): void {
    const cfg = BOSS_ATTACK_CONFIG.crosshairSweep;
    const baseAngle = world.random() * Math.PI * 2;
    const dir = world.random() < 0.5 ? 1 : -1;

    spawnCrosshairStep(world, boss, baseAngle);

    for (let step = 1; step < cfg.steps; step++) {
      const stepAngle = baseAngle + dir * step * cfg.rotationStepRad;
      world.bossState.scheduledActions.push({
        executeAt: world.time + step * cfg.stepIntervalSec,
        run: (w, b) => spawnCrosshairStep(w, b, stepAngle),
      });
    }
  },

  execute(): void {
    // Beam lanes auto-detonate via HAZARD_ZONE.onExpire
  },
};
