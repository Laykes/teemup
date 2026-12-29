import {
  BOSS_CONFIG,
  BOSS_CRATER_RADIUS,
  BOT_SCALING_WEIGHT,
  isBossOrPart,
} from '../../shared/config.js';
import type { ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';

export function computeAvgPlayerLevel(
  players: ReadonlyMap<string, ServerPlayer>
): number {
  if (players.size === 0) return 0;
  let sum = 0;
  for (const p of players.values()) {
    sum += p.level;
  }
  return sum / players.size;
}

export function countCraterParticipants(world: GameWorld): number {
  let craterParticipants = 0;
  const botWeight = world.bossConfig?.botScalingWeight ?? BOT_SCALING_WEIGHT;
  for (const p of world.playerSpatialHash.queryRadius(0, 0, BOSS_CRATER_RADIUS)) {
    if (p.dead) continue;
    if (Math.hypot(p.x, p.y) <= BOSS_CRATER_RADIUS) {
      craterParticipants += p.isBot ? botWeight : 1;
    }
  }
  return craterParticipants;
}

export function computeBossParticipantScale(
  participants: number,
  bossConfig: Pick<typeof BOSS_CONFIG, 'perParticipantScale'>
): number {
  return 1 + Math.max(0, participants - 1) * bossConfig.perParticipantScale;
}

export function cleanupBossEntities(world: GameWorld): void {
  const bossId = world.bossState.bossEntityId;
  if (bossId) {
    world.enemies.delete(bossId);
    world.bossState.bossEntityId = null;
  }
  for (const id of Array.from(world.bossState.pylonIds)) {
    world.enemies.delete(id);
  }
  for (const [id, enemy] of world.enemies.entries()) {
    if (isBossOrPart(enemy)) {
      world.enemies.delete(id);
    }
  }
  for (const [zId, zone] of world.zones.entries()) {
    if (
      (bossId !== null && zone.ownerId === bossId) ||
      zone.kind === 'BOSS_SAFE_ZONE' ||
      zone.kind === 'BOSS_SOAK_ZONE' ||
      zone.variant?.startsWith('BOSS_')
    ) {
      world.zones.delete(zId);
    }
  }
  world.bossState.scheduledActions.length = 0;
  world.bossState.mechanicHint = null;
  world.bossState.pylonIds.clear();
  world.bossState.shieldActive = false;
}
