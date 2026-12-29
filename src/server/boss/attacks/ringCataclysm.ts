import { BOSS_ATTACK_CONFIG } from '../../../shared/config.js';
import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { computeBossParticipantScale } from '../scaling.js';
import type { BossAttackHandler } from '../types.js';

type RingMode = 'OUTER_STORM' | 'INNER_NOVA';

function spawnRingBeat(
  world: GameWorld,
  boss: ServerEnemy,
  mode: RingMode
): void {
  const cfg = BOSS_ATTACK_CONFIG.ringCataclysm;
  const scaleMul = computeBossParticipantScale(
    boss.activeParticipants,
    world.bossConfig
  );
  const dmg = Math.round(cfg.damage * scaleMul);

  if (mode === 'OUTER_STORM') {
    world.bossState.mechanicHint = 'GET CLOSE TO BOSS (INNER SAFE)!';
    world.spawnZone({
      ownerId: boss.id,
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_RING_OUTER',
      x: boss.x,
      y: boss.y,
      innerRadius: cfg.innerSafeRadius,
      radius: cfg.outerRadius,
      duration: cfg.telegraphSec,
      damage: dmg,
      triggered: false,
    });
  } else {
    world.bossState.mechanicHint = 'RUN OUT OF CENTER (OUTER SAFE)!';
    world.spawnZone({
      ownerId: boss.id,
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_SINGULARITY',
      x: boss.x,
      y: boss.y,
      radius: cfg.innerNovaRadius,
      duration: cfg.telegraphSec,
      damage: dmg,
      triggered: false,
    });
  }
}

export const ringCataclysmAttack: BossAttackHandler = {
  id: 'RING_CATACLYSM',
  name: 'Ring Cataclysm',
  mechanicHint: 'CHECK RING — STEP IN OR OUT!',
  cooldown: BOSS_ATTACK_CONFIG.ringCataclysm.cooldown,
  telegraphDuration: BOSS_ATTACK_CONFIG.ringCataclysm.telegraphSec,

  telegraph(world: GameWorld, boss: ServerEnemy): void {
    const cfg = BOSS_ATTACK_CONFIG.ringCataclysm;
    const prevMode = world.bossState.attackPayload.lastRingMode as
      | RingMode
      | undefined;
    const mode: RingMode = prevMode
      ? prevMode === 'OUTER_STORM'
        ? 'INNER_NOVA'
        : 'OUTER_STORM'
      : world.random() < 0.5
        ? 'OUTER_STORM'
        : 'INNER_NOVA';

    world.bossState.attackPayload.lastRingMode = mode;
    spawnRingBeat(world, boss, mode);

    if (world.bossState.bossPhase >= 3) {
      const opposite: RingMode =
        mode === 'OUTER_STORM' ? 'INNER_NOVA' : 'OUTER_STORM';
      world.bossState.scheduledActions.push({
        executeAt: world.time + cfg.p3SecondBeatDelaySec,
        run: (w, b) => spawnRingBeat(w, b, opposite),
      });
    }
  },

  execute(): void {
    // Zones auto-detonate via HAZARD_ZONE.onExpire
  },
};
