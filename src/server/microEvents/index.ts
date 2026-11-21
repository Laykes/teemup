import {
  MAP_RADIUS,
  MICRO_EVENT_CONFIG,
  MICRO_EVENT_KINDS,
  MICRO_EVENT_META,
  type MicroEventConfig,
} from '../../shared/config.js';
import { clampToArena } from '../../shared/sim/movement.js';
import type {
  MicroEventKind,
  MicroEventNetState,
} from '../../shared/types.js';
import type { MicroEventConfigOverride, ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { isPlayerAfk } from '../playerLifecycle.js';
import type { CombatHook } from '../systems/combat.js';
import { overchargeShrineHandler } from './handlers/overchargeShrine.js';
import { riftRunnerHandler } from './handlers/riftRunner.js';
import { swarmFrenzyHandler } from './handlers/swarmFrenzy.js';
import type {
  ActiveMicroEventRuntime,
  MicroEventHandler,
  OverchargeShrineRuntime,
  RiftRunnerRuntime,
  ServerMicroEventState,
  SwarmFrenzyRuntime,
} from './types.js';

export type {
  ActiveMicroEventRuntime,
  MicroEventHandler,
  OverchargeShrineRuntime,
  ResolvedMicroEventBanner,
  RiftRunnerRuntime,
  ServerMicroEventState,
  SwarmFrenzyRuntime,
} from './types.js';

const MICRO_EVENT_HANDLERS: {
  RIFT_RUNNER: MicroEventHandler<RiftRunnerRuntime>;
  SWARM_FRENZY: MicroEventHandler<SwarmFrenzyRuntime>;
  OVERCHARGE_SHRINE: MicroEventHandler<OverchargeShrineRuntime>;
} = {
  RIFT_RUNNER: riftRunnerHandler,
  SWARM_FRENZY: swarmFrenzyHandler,
  OVERCHARGE_SHRINE: overchargeShrineHandler,
};

function getHandlerForActive(
  active: ActiveMicroEventRuntime
): MicroEventHandler<ActiveMicroEventRuntime> {
  return MICRO_EVENT_HANDLERS[active.kind] as MicroEventHandler<ActiveMicroEventRuntime>;
}

export function mergeMicroEventConfig(
  overrides?: MicroEventConfigOverride
): MicroEventConfig {
  if (!overrides) {
    return {
      ...MICRO_EVENT_CONFIG,
      riftRunner: { ...MICRO_EVENT_CONFIG.riftRunner },
      swarmFrenzy: { ...MICRO_EVENT_CONFIG.swarmFrenzy },
      overchargeShrine: {
        ...MICRO_EVENT_CONFIG.overchargeShrine,
        eliteSpawnThresholds: [
          ...MICRO_EVENT_CONFIG.overchargeShrine.eliteSpawnThresholds,
        ],
      },
    };
  }
  return {
    ...MICRO_EVENT_CONFIG,
    ...overrides,
    riftRunner: {
      ...MICRO_EVENT_CONFIG.riftRunner,
      ...overrides.riftRunner,
    },
    swarmFrenzy: {
      ...MICRO_EVENT_CONFIG.swarmFrenzy,
      ...overrides.swarmFrenzy,
    },
    overchargeShrine: {
      ...MICRO_EVENT_CONFIG.overchargeShrine,
      ...overrides.overchargeShrine,
      eliteSpawnThresholds: overrides.overchargeShrine?.eliteSpawnThresholds
        ? [...overrides.overchargeShrine.eliteSpawnThresholds]
        : [...MICRO_EVENT_CONFIG.overchargeShrine.eliteSpawnThresholds],
    },
  };
}

export function createMicroEventState(
  enabled: boolean,
  overrides?: MicroEventConfigOverride
): ServerMicroEventState {
  const config = mergeMicroEventConfig(overrides);
  return {
    enabled,
    config,
    nextEventAtRunElapsed: config.firstEventSec,
    eventSeq: 0,
    kindBag: [],
    lastKind: null,
    active: null,
    resolved: null,
  };
}

export function resetMicroEventState(world: GameWorld): void {
  const state = world.microEventState;
  if (!state) return;
  if (state.active) {
    getHandlerForActive(state.active).onEnd?.(world, state.active);
    state.active = null;
  }
  state.resolved = null;
  state.nextEventAtRunElapsed = state.config.firstEventSec;
}

function pickNextMicroEventKind(world: GameWorld): MicroEventKind {
  const state = world.microEventState;
  if (state.kindBag.length === 0) {
    const fresh: MicroEventKind[] = [...MICRO_EVENT_KINDS];
    for (let i = fresh.length - 1; i > 0; i--) {
      const j = Math.floor(world.random() * (i + 1));
      const tmp = fresh[i];
      fresh[i] = fresh[j];
      fresh[j] = tmp;
    }
    if (
      state.lastKind &&
      fresh.length > 1 &&
      fresh[0] === state.lastKind
    ) {
      const swapIdx = 1 + Math.floor(world.random() * (fresh.length - 1));
      const tmp = fresh[0];
      fresh[0] = fresh[swapIdx];
      fresh[swapIdx] = tmp;
    }
    state.kindBag = fresh;
  }
  const next = state.kindBag.shift()!;
  state.lastKind = next;
  return next;
}

function clampEventRingPosition(
  x: number,
  y: number,
  minR: number,
  maxR: number,
  rng: () => number
): { x: number; y: number } {
  const dist = Math.hypot(x, y);
  if (dist < 1e-3) {
    const a = rng() * Math.PI * 2;
    return { x: Math.cos(a) * minR, y: Math.sin(a) * minR };
  }
  const clampedR = Math.max(minR, Math.min(maxR, dist));
  return {
    x: (x / dist) * clampedR,
    y: (y / dist) * clampedR,
  };
}

function pickMicroEventPosition(world: GameWorld): { x: number; y: number } {
  const cfg = world.microEventState.config;
  const activeHumans: ServerPlayer[] = [];
  const alivePlayers: ServerPlayer[] = [];

  for (const p of world.players.values()) {
    if (p.dead) continue;
    alivePlayers.push(p);
    if (!p.isBot && !isPlayerAfk(p, world.time)) {
      activeHumans.push(p);
    }
  }

  const pool = activeHumans.length > 0 ? activeHumans : alivePlayers;
  if (pool.length === 0) {
    return world.randomOuterRingPosition(cfg.minArenaRadius, cfg.maxArenaRadius);
  }

  const anchor = pool[Math.floor(world.random() * pool.length)];
  const offsetDist =
    cfg.spawnOffsetMin +
    world.random() * Math.max(0, cfg.spawnOffsetMax - cfg.spawnOffsetMin);
  const angle = world.random() * Math.PI * 2;

  return clampEventRingPosition(
    anchor.x + Math.cos(angle) * offsetDist,
    anchor.y + Math.sin(angle) * offsetDist,
    cfg.minArenaRadius,
    cfg.maxArenaRadius,
    () => world.random()
  );
}

export function triggerMicroEvent(
  world: GameWorld,
  forcedKind: 'RIFT_RUNNER',
  forcedPos?: { x: number; y: number }
): RiftRunnerRuntime;
export function triggerMicroEvent(
  world: GameWorld,
  forcedKind: 'SWARM_FRENZY',
  forcedPos?: { x: number; y: number }
): SwarmFrenzyRuntime;
export function triggerMicroEvent(
  world: GameWorld,
  forcedKind: 'OVERCHARGE_SHRINE',
  forcedPos?: { x: number; y: number }
): OverchargeShrineRuntime;
export function triggerMicroEvent(
  world: GameWorld,
  forcedKind?: MicroEventKind,
  forcedPos?: { x: number; y: number }
): ActiveMicroEventRuntime;
export function triggerMicroEvent(
  world: GameWorld,
  forcedKind?: MicroEventKind,
  forcedPos?: { x: number; y: number }
): ActiveMicroEventRuntime {
  const state = world.microEventState;
  if (state.active) {
    getHandlerForActive(state.active).onEnd?.(world, state.active);
    state.active = null;
  }
  state.resolved = null;

  const cfg = state.config;
  const kind = forcedKind ?? pickNextMicroEventKind(world);
  if (forcedKind) {
    state.lastKind = forcedKind;
  }

  const pos = forcedPos
    ? clampToArena(forcedPos.x, forcedPos.y, 60, MAP_RADIUS - 120)
    : pickMicroEventPosition(world);

  const id = `me_${++state.eventSeq}`;
  const handler = MICRO_EVENT_HANDLERS[kind] as MicroEventHandler<ActiveMicroEventRuntime>;
  const active = handler.onStart(world, id, pos);

  state.active = active;
  state.nextEventAtRunElapsed = Math.max(
    state.nextEventAtRunElapsed + cfg.intervalSec,
    world.bossState.runElapsedSec + cfg.intervalSec
  );

  world.events.push({
    type: 'micro_event',
    eventId: active.id,
    kind: active.kind,
    phase: 'STARTED',
    x: active.x,
    y: active.y,
    radius: active.radius,
  });

  return active;
}

export function updateMicroEventSystem(world: GameWorld, dt: number): void {
  const state = world.microEventState;
  if (!state) return;
  const now = world.time;

  if (state.resolved && now >= state.resolved.expiresAt) {
    state.resolved = null;
  }

  // Micro-events only run during FARMING; clean up if boss awakening begins
  if (world.bossState.runPhase !== 'FARMING') {
    if (state.active) {
      getHandlerForActive(state.active).onEnd?.(world, state.active);
      state.active = null;
    }
    return;
  }

  if (state.active) {
    getHandlerForActive(state.active).onTick(world, state.active, dt);
    return;
  }

  // Schedule next event every ~90s during FARMING
  if (!state.enabled) return;
  if (world.players.size === 0) return;

  const bossCountdown = world.bossState.countdown;
  if (bossCountdown < state.config.minBossCountdownSec) {
    return;
  }

  if (world.bossState.runElapsedSec >= state.nextEventAtRunElapsed) {
    triggerMicroEvent(world);
  }
}

export function microEventRequiresPostTickSpatialRebuild(
  world: GameWorld
): boolean {
  const active = world.microEventState?.active;
  if (!active) return false;
  return Boolean(getHandlerForActive(active).requiresPostTickSpatialRebuild);
}

export function isMicroEventDedicatedMinimapBeaconEnemy(
  world: GameWorld,
  enemyId: string
): boolean {
  const active = world.microEventState?.active;
  if (!active) return false;
  return Boolean(
    getHandlerForActive(active).isDedicatedMinimapBeaconEnemy?.(active, enemyId)
  );
}

export function getActiveMicroEventXpMultiplier(world: {
  microEventState?: ServerMicroEventState;
}): number {
  const active = world.microEventState?.active;
  if (!active) return 1;
  return (
    getHandlerForActive(active).getXpMultiplier?.(
      world as GameWorld,
      active
    ) ?? 1
  );
}

export function getMicroEventNetState(
  world: GameWorld
): MicroEventNetState | null {
  const state = world.microEventState;
  if (!state) return null;

  if (state.active) {
    return getHandlerForActive(state.active).serialize(world, state.active);
  }

  if (state.resolved && world.time < state.resolved.expiresAt) {
    const res = state.resolved;
    const meta = MICRO_EVENT_META[res.kind];
    return {
      id: res.id,
      kind: res.kind,
      phase: res.phase,
      title: meta.title,
      subtitle: res.rewardText,
      x: res.x,
      y: res.y,
      radius: res.radius,
      remaining: Math.max(
        0,
        Math.round((res.expiresAt - world.time) * 10) / 10
      ),
      duration: res.duration,
      progress: res.phase === 'COMPLETED' ? 1 : 0,
      rewardText: res.rewardText,
      ...(res.killsCount !== undefined ? { killsCount: res.killsCount } : {}),
    };
  }

  return null;
}

export function createMicroEventCombatHook(world: GameWorld): CombatHook {
  return {
    onDamageDealt(ctx) {
      const active = world.microEventState?.active;
      if (!active || !ctx.source || !ctx.source.isPlayer || ctx.target.isPlayer) {
        return;
      }
      getHandlerForActive(active).onDamageDealt?.(world, active, ctx);
    },

    onKill(ctx) {
      const active = world.microEventState?.active;
      if (!active || ctx.target.isPlayer) return;
      getHandlerForActive(active).onKill?.(world, active, ctx);
    },
  };
}
