import type { ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { isPlayerAfk } from '../playerLifecycle.js';
import type { ActiveMicroEventRuntime } from './types.js';

export function cleanupEventEnemies(
  world: GameWorld,
  active: ActiveMicroEventRuntime
): void {
  if (active.kind === 'RIFT_RUNNER' && active.runnerEntityId) {
    world.enemies.delete(active.runnerEntityId);
  }
  for (const enemyId of active.spawnedEnemyIds) {
    world.enemies.delete(enemyId);
  }
  active.spawnedEnemyIds.clear();
}

export function countAliveEventEnemies(
  world: GameWorld,
  active: ActiveMicroEventRuntime
): number {
  let count = 0;
  for (const id of Array.from(active.spawnedEnemyIds)) {
    const enemy = world.enemies.get(id);
    if (!enemy || enemy.dead || enemy.hp <= 0) {
      active.spawnedEnemyIds.delete(id);
    } else {
      count++;
    }
  }
  return count;
}

export function resolveMicroEvent(
  world: GameWorld,
  active: ActiveMicroEventRuntime,
  phase: 'COMPLETED' | 'FAILED',
  rewardText: string
): void {
  const state = world.microEventState;
  const now = world.time;
  const bannerDuration = state.config.resolvedBannerSec;

  state.resolved = {
    id: active.id,
    kind: active.kind,
    phase,
    x: active.x,
    y: active.y,
    radius: active.radius,
    expiresAt: now + bannerDuration,
    duration: bannerDuration,
    rewardText,
    ...(active.kind === 'SWARM_FRENZY'
      ? { killsCount: active.killsCount }
      : {}),
  };
  state.active = null;

  world.events.push({
    type: 'micro_event',
    eventId: active.id,
    kind: active.kind,
    phase,
    x: active.x,
    y: active.y,
    radius: active.radius,
    rewardText,
  });
}

export function collectEligibleRewardPlayers(
  world: GameWorld,
  active: ActiveMicroEventRuntime,
  rewardRadius: number,
  guaranteedPlayerId?: string
): ServerPlayer[] {
  const radiusSq = rewardRadius * rewardRadius;
  const chosen = new Map<string, ServerPlayer>();

  if (guaranteedPlayerId) {
    const killer = world.players.get(guaranteedPlayerId);
    if (killer && !killer.dead) {
      chosen.set(killer.id, killer);
    }
  }

  for (const pid of active.participantIds) {
    const p = world.players.get(pid);
    if (p && !p.dead) {
      chosen.set(p.id, p);
    }
  }

  for (const p of world.players.values()) {
    if (p.dead || chosen.has(p.id)) continue;
    if (!p.isBot && isPlayerAfk(p, world.time)) continue;
    const dx = p.x - active.x;
    const dy = p.y - active.y;
    if (dx * dx + dy * dy <= radiusSq) {
      chosen.set(p.id, p);
    }
  }

  return Array.from(chosen.values());
}
