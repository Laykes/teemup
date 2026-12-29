import {
  BOSS_ATTACK_CONFIG,
  BOSS_CRATER_RADIUS,
} from '../../../shared/config.js';
import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { computeBossParticipantScale } from '../scaling.js';
import type { BossAttackHandler } from '../types.js';

function spawnLightningWave(
  world: GameWorld,
  boss: ServerEnemy,
  waveIndex: number
): void {
  const cfg = BOSS_ATTACK_CONFIG.lightningScatter;
  const count =
    world.bossState.bossPhase >= 3 ? cfg.p3CirclesPerWave : cfg.circlesPerWave;
  const scaleMul = computeBossParticipantScale(
    boss.activeParticipants,
    world.bossConfig
  );
  const dmg = Math.round(cfg.damage * scaleMul);

  const craterPlayers = world.playerSpatialHash
    .queryRadius(0, 0, BOSS_CRATER_RADIUS)
    .filter((p) => !p.dead);

  const spawned: Array<{ x: number; y: number }> = [];
  const maxDist = BOSS_CRATER_RADIUS - cfg.radius - 10;

  for (let i = 0; i < craterPlayers.length && spawned.length < count; i++) {
    const p = craterPlayers[i];
    let x = p.x + p.vx * 0.25;
    let y = p.y + p.vy * 0.25;
    const d = Math.hypot(x, y);
    if (d > maxDist && d > 0) {
      x = (x / d) * maxDist;
      y = (y / d) * maxDist;
    }
    spawned.push({ x, y });
  }

  const remaining = count - spawned.length;
  const baseAngle = world.random() * Math.PI * 2 + waveIndex * 0.55;
  const ringR = Math.min(maxDist, 195 + (waveIndex % 2) * 185);
  for (let i = 0; i < remaining; i++) {
    const a = baseAngle + (i * Math.PI * 2) / Math.max(1, remaining);
    const r = Math.min(maxDist, Math.max(70, ringR + (world.random() - 0.5) * 90));
    let x = boss.x + Math.cos(a) * r;
    let y = boss.y + Math.sin(a) * r;
    const d = Math.hypot(x, y);
    if (d > maxDist && d > 0) {
      x = (x / d) * maxDist;
      y = (y / d) * maxDist;
    }
    spawned.push({ x, y });
  }

  for (const pos of spawned) {
    world.spawnZone({
      ownerId: boss.id,
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_MICRO_AOE',
      x: pos.x,
      y: pos.y,
      radius: cfg.radius,
      duration: cfg.telegraphSec,
      damage: dmg,
      triggered: false,
    });
  }
}

export const lightningScatterAttack: BossAttackHandler = {
  id: 'LIGHTNING_SCATTER',
  name: 'Lightning Scatter',
  mechanicHint: 'KEEP MOVING — STORM STRIKES!',
  cooldown: BOSS_ATTACK_CONFIG.lightningScatter.cooldown,
  telegraphDuration: BOSS_ATTACK_CONFIG.lightningScatter.castDuration,

  telegraph(world: GameWorld, boss: ServerEnemy): void {
    const cfg = BOSS_ATTACK_CONFIG.lightningScatter;
    spawnLightningWave(world, boss, 0);

    for (let wave = 1; wave < cfg.waves; wave++) {
      const idx = wave;
      world.bossState.scheduledActions.push({
        executeAt: world.time + wave * cfg.waveIntervalSec,
        run: (w, b) => spawnLightningWave(w, b, idx),
      });
    }
  },

  execute(): void {
    // Individual micro-AoE strikes detonate via HAZARD_ZONE.onExpire
  },
};
