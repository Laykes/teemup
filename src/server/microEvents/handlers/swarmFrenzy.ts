import { MAP_RADIUS, MICRO_EVENT_META } from '../../../shared/config.js';
import { GLOBAL_XP_CONFIG } from '../../../shared/talents.js';
import { clampToArena } from '../../../shared/sim/movement.js';
import type { MicroEventNetState } from '../../../shared/types.js';
import type { GameWorld } from '../../gameWorld.js';
import { awardGlobalXp } from '../../systems/talentSystem.js';
import {
  cleanupEventEnemies,
  collectEligibleRewardPlayers,
  countAliveEventEnemies,
  resolveMicroEvent,
} from '../shared.js';
import type { MicroEventHandler, SwarmFrenzyRuntime } from '../types.js';

function spawnSwarmFrenzyWave(
  world: GameWorld,
  active: SwarmFrenzyRuntime
): void {
  const cfg = world.microEventState.config.swarmFrenzy;
  const currentAlive = countAliveEventEnemies(world, active);
  const toSpawn = Math.min(
    cfg.swarmersPerWave,
    Math.max(0, cfg.maxActiveSwarmers - currentAlive)
  );
  if (toSpawn <= 0) return;

  // Spawn in 3 tight cluster packs along the frenzy perimeter for satisfying AoE clumps
  const packCount = 3;
  const baseAngle = world.random() * Math.PI * 2;

  for (let i = 0; i < toSpawn; i++) {
    const packIdx = i % packCount;
    const packAngle = baseAngle + (packIdx * Math.PI * 2) / packCount;
    const angleJitter = (world.random() - 0.5) * 0.28;
    const dist = cfg.radius * (0.55 + world.random() * 0.42);
    const pos = clampToArena(
      active.x + Math.cos(packAngle + angleJitter) * dist,
      active.y + Math.sin(packAngle + angleJitter) * dist,
      24,
      MAP_RADIUS - 40
    );
    const swarmer = world.spawnEnemy('SWARMER', pos);
    swarmer.speed = cfg.swarmerSpeed;
    swarmer.aggroRadius = cfg.swarmerAggroRadius;
    active.spawnedEnemyIds.add(swarmer.id);
  }
}

export const swarmFrenzyHandler: MicroEventHandler<SwarmFrenzyRuntime> = {
  kind: 'SWARM_FRENZY',

  onStart(world, id, pos): SwarmFrenzyRuntime {
    const cfg = world.microEventState.config.swarmFrenzy;
    const now = world.time;

    const active: SwarmFrenzyRuntime = {
      id,
      kind: 'SWARM_FRENZY',
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      radius: cfg.radius,
      startedAt: now,
      expiresAt: now + cfg.durationSec,
      duration: cfg.durationSec,
      nextWaveAt: now + cfg.waveIntervalSec,
      killsCount: 0,
      spawnedEnemyIds: new Set<string>(),
      participantIds: new Set<string>(),
    };

    spawnSwarmFrenzyWave(world, active);
    return active;
  },

  onTick(world, active): void {
    const now = world.time;
    const cfg = world.microEventState.config.swarmFrenzy;
    const elapsed = now - active.startedAt;

    if (now >= active.expiresAt) {
      const recipients = collectEligibleRewardPlayers(
        world,
        active,
        active.radius
      );
      for (const player of recipients) {
        awardGlobalXp(player, GLOBAL_XP_CONFIG.microEventBonus);
      }
      cleanupEventEnemies(world, active);
      resolveMicroEvent(
        world,
        active,
        'COMPLETED',
        `${active.killsCount} SWARMERS SLAIN • 2× XP ENDED`
      );
      return;
    }

    if (elapsed < cfg.waveCutoffSec && now >= active.nextWaveAt) {
      spawnSwarmFrenzyWave(world, active);
      active.nextWaveAt = now + cfg.waveIntervalSec;
    }
  },

  onKill(_world, active, ctx): void {
    const isEventEnemy = active.spawnedEnemyIds.has(ctx.target.id);
    const dx = ctx.target.x - active.x;
    const dy = ctx.target.y - active.y;
    const inZone = dx * dx + dy * dy <= active.radius * active.radius;

    if (!isEventEnemy && !inZone) {
      return;
    }

    active.spawnedEnemyIds.delete(ctx.target.id);
    active.killsCount++;
    if (ctx.killer && ctx.killer.isPlayer) {
      active.participantIds.add(ctx.killerId);
    }
  },

  onEnd(world, active): void {
    cleanupEventEnemies(world, active);
  },

  serialize(world, active): MicroEventNetState {
    const meta = MICRO_EVENT_META[active.kind];
    const remaining = Math.max(
      0,
      Math.round((active.expiresAt - world.time) * 10) / 10
    );
    const progress = Math.max(
      0,
      Math.min(1, 1 - remaining / Math.max(0.01, active.duration))
    );

    return {
      id: active.id,
      kind: active.kind,
      phase: 'ACTIVE',
      title: meta.title,
      subtitle: meta.subtitle,
      x: active.x,
      y: active.y,
      radius: active.radius,
      remaining,
      duration: active.duration,
      progress: Math.round(progress * 1000) / 1000,
      xpMultiplier: world.microEventState.config.swarmFrenzy.xpMultiplier,
      killsCount: active.killsCount,
    };
  },

  getXpMultiplier(world): number {
    return world.microEventState.config.swarmFrenzy.xpMultiplier;
  },
};
