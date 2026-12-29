import {
  BOSS_ATTACK_CONFIG,
  BOSS_CRATER_RADIUS,
} from '../../../shared/config.js';
import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { computeBossParticipantScale } from '../scaling.js';
import type { BossAttackHandler } from '../types.js';

function spawnEmberWave(world: GameWorld, boss: ServerEnemy): void {
  const cfg = BOSS_ATTACK_CONFIG.emberBarrage;
  const count =
    world.bossState.bossPhase >= 3 ? cfg.p3CirclesPerWave : cfg.circlesPerWave;
  const scaleMul = computeBossParticipantScale(
    boss.activeParticipants,
    world.bossConfig
  );
  const dmg = Math.round(cfg.damage * scaleMul);

  const craterPlayers = world.playerSpatialHash
    .queryRadius(0, 0, BOSS_CRATER_RADIUS - cfg.radius)
    .filter((p) => !p.dead);

  const spawned: Array<{ x: number; y: number }> = [];
  const targetPlayerQuota = Math.min(
    craterPlayers.length,
    Math.ceil(count * 0.5)
  );

  for (let i = 0; i < targetPlayerQuota; i++) {
    const p = craterPlayers[i];
    const jitterAngle = world.random() * Math.PI * 2;
    const jitterR = world.random() * 24;
    let x = p.x + Math.cos(jitterAngle) * jitterR;
    let y = p.y + Math.sin(jitterAngle) * jitterR;
    const maxDist = BOSS_CRATER_RADIUS - cfg.radius - 10;
    const d = Math.hypot(x, y);
    if (d > maxDist && d > 0) {
      x = (x / d) * maxDist;
      y = (y / d) * maxDist;
    }
    spawned.push({ x, y });
  }

  const minSpacing = cfg.radius * 1.45;
  while (spawned.length < count) {
    let placed = false;
    for (let attempt = 0; attempt < 16; attempt++) {
      const a = world.random() * Math.PI * 2;
      const r =
        110 +
        Math.sqrt(world.random()) * (BOSS_CRATER_RADIUS - 70 - 110);
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      const tooClose = spawned.some(
        (s) => Math.hypot(s.x - x, s.y - y) < minSpacing
      );
      if (!tooClose) {
        spawned.push({ x, y });
        placed = true;
        break;
      }
    }
    if (!placed) {
      const fallbackA = (spawned.length * Math.PI * 2) / count + world.random() * 0.4;
      const fallbackR = 220 + (spawned.length % 3) * 145;
      spawned.push({
        x: Math.cos(fallbackA) * fallbackR,
        y: Math.sin(fallbackA) * fallbackR,
      });
    }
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

export const emberBarrageAttack: BossAttackHandler = {
  id: 'EMBER_BARRAGE',
  name: 'Ember Barrage',
  mechanicHint: 'DODGE RAPID AOES!',
  cooldown: BOSS_ATTACK_CONFIG.emberBarrage.cooldown,
  telegraphDuration: BOSS_ATTACK_CONFIG.emberBarrage.castDuration,

  telegraph(world: GameWorld, boss: ServerEnemy): void {
    const cfg = BOSS_ATTACK_CONFIG.emberBarrage;
    spawnEmberWave(world, boss);

    for (let wave = 1; wave < cfg.waves; wave++) {
      world.bossState.scheduledActions.push({
        executeAt: world.time + wave * cfg.waveIntervalSec,
        run: (w, b) => spawnEmberWave(w, b),
      });
    }
  },

  execute(): void {
    // Individual micro-AoE circles detonate via HAZARD_ZONE.onExpire
  },
};
