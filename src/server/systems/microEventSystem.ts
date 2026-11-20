import {
  BOSS_CRATER_RADIUS,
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
  MicroEventPhase,
} from '../../shared/types.js';
import { isPlayerAfk } from '../bots/buddyMatcher.js';
import type {
  MicroEventConfigOverride,
  ServerEnemy,
  ServerPlayer,
} from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { applyDamage, applyHeal, type CombatHook } from './combat.js';
import { addEffect, getEffectModifiers } from './effectSystem.js';
import { updateEnemyScaling } from './enemySystem.js';
import { recordFlowAction } from './flowSystem.js';
import { grantBonusPerkDraft } from './perkSystem.js';
import { decayThreat } from './threatSystem.js';

export interface ActiveMicroEventRuntime {
  id: string;
  kind: MicroEventKind;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  minRadius: number;
  startedAt: number;
  expiresAt: number;
  duration: number;
  runnerEntityId: string | null;
  nextTrailOrbAt: number;
  nextJukeAt: number;
  weavePhase: number;
  nextWaveAt: number;
  killsCount: number;
  holdElapsed: number;
  emptyElapsed: number;
  playersInside: number;
  triggeredEliteThresholds: Set<number>;
  spawnedEnemyIds: Set<string>;
  participantIds: Set<string>;
}

export interface ResolvedMicroEventBanner {
  id: string;
  kind: MicroEventKind;
  phase: Extract<MicroEventPhase, 'COMPLETED' | 'FAILED'>;
  x: number;
  y: number;
  radius: number;
  expiresAt: number;
  duration: number;
  rewardText: string;
  killsCount?: number;
}

export interface ServerMicroEventState {
  enabled: boolean;
  config: MicroEventConfig;
  nextEventAtRunElapsed: number;
  eventSeq: number;
  kindBag: MicroEventKind[];
  lastKind: MicroEventKind | null;
  active: ActiveMicroEventRuntime | null;
  resolved: ResolvedMicroEventBanner | null;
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

function cleanupEventEnemies(
  world: GameWorld,
  active: ActiveMicroEventRuntime
): void {
  if (active.runnerEntityId) {
    world.enemies.delete(active.runnerEntityId);
  }
  for (const enemyId of active.spawnedEnemyIds) {
    world.enemies.delete(enemyId);
  }
  active.spawnedEnemyIds.clear();
}

export function resetMicroEventState(world: GameWorld): void {
  const state = world.microEventState;
  if (!state) return;
  if (state.active) {
    cleanupEventEnemies(world, state.active);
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
  forcedKind?: MicroEventKind,
  forcedPos?: { x: number; y: number }
): ActiveMicroEventRuntime {
  const state = world.microEventState;
  if (state.active) {
    cleanupEventEnemies(world, state.active);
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
  const now = world.time;

  let duration = cfg.riftRunner.durationSec;
  let radius = 140;
  let maxRadius = 140;
  let minRadius = 140;

  if (kind === 'SWARM_FRENZY') {
    duration = cfg.swarmFrenzy.durationSec;
    radius = cfg.swarmFrenzy.radius;
    maxRadius = radius;
    minRadius = radius;
  } else if (kind === 'OVERCHARGE_SHRINE') {
    duration = cfg.overchargeShrine.maxEventDurationSec;
    radius = cfg.overchargeShrine.startRadius;
    maxRadius = cfg.overchargeShrine.startRadius;
    minRadius = cfg.overchargeShrine.minRadius;
  }

  const active: ActiveMicroEventRuntime = {
    id,
    kind,
    x: Math.round(pos.x),
    y: Math.round(pos.y),
    radius,
    maxRadius,
    minRadius,
    startedAt: now,
    expiresAt: now + duration,
    duration,
    runnerEntityId: null,
    nextTrailOrbAt: now + cfg.riftRunner.trailOrbIntervalSec,
    nextJukeAt: now + cfg.riftRunner.jukeCooldownSec * 0.65,
    weavePhase: world.random() * Math.PI * 2,
    nextWaveAt: now,
    killsCount: 0,
    holdElapsed: 0,
    emptyElapsed: 0,
    playersInside: 0,
    triggeredEliteThresholds: new Set<number>(),
    spawnedEnemyIds: new Set<string>(),
    participantIds: new Set<string>(),
  };

  if (kind === 'RIFT_RUNNER') {
    const runner = world.spawnEnemy('RIFT_RUNNER', { x: active.x, y: active.y });
    active.runnerEntityId = runner.id;
    active.spawnedEnemyIds.add(runner.id);
  } else if (kind === 'SWARM_FRENZY') {
    spawnSwarmFrenzyWave(world, active);
    active.nextWaveAt = now + cfg.swarmFrenzy.waveIntervalSec;
  } else if (kind === 'OVERCHARGE_SHRINE') {
    spawnShrineEliteWave(world, active, 0);
    active.triggeredEliteThresholds.add(0);
  }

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

function resolveMicroEvent(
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

function collectEligibleRewardPlayers(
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

function completeRiftRunner(
  world: GameWorld,
  active: ActiveMicroEventRuntime,
  deathX: number,
  deathY: number,
  killerId?: string
): void {
  const cfg = world.microEventState.config.riftRunner;
  active.x = Math.round(deathX);
  active.y = Math.round(deathY);

  // Explode into a dense XP-orb fountain around the kill point
  for (let i = 0; i < cfg.fountainOrbCount; i++) {
    const angle =
      (i / cfg.fountainOrbCount) * Math.PI * 2 +
      (world.random() - 0.5) * 0.25;
    const dist =
      cfg.fountainScatterMin +
      world.random() * (cfg.fountainScatterMax - cfg.fountainScatterMin);
    const orbPos = clampToArena(
      deathX + Math.cos(angle) * dist,
      deathY + Math.sin(angle) * dist,
      20,
      MAP_RADIUS - 30
    );
    world.spawnXpOrb({
      x: orbPos.x,
      y: orbPos.y,
      value: cfg.fountainOrbXp,
    });
  }

  const recipients = collectEligibleRewardPlayers(
    world,
    active,
    cfg.rewardRadius,
    killerId
  );
  for (const player of recipients) {
    grantBonusPerkDraft(player, { epicOnly: false }, () => world.random());
  }

  active.spawnedEnemyIds.clear();
  resolveMicroEvent(
    world,
    active,
    'COMPLETED',
    'XP FOUNTAIN + FREE PERK DRAFT!'
  );
}

function updateRiftRunner(
  world: GameWorld,
  active: ActiveMicroEventRuntime,
  dt: number
): void {
  const now = world.time;
  const cfg = world.microEventState.config.riftRunner;
  const runner = active.runnerEntityId
    ? world.enemies.get(active.runnerEntityId)
    : undefined;

  if (!runner || runner.dead || runner.hp <= 0) {
    completeRiftRunner(world, active, active.x, active.y);
    return;
  }

  if (now >= active.expiresAt) {
    world.enemies.delete(runner.id);
    active.spawnedEnemyIds.delete(runner.id);
    resolveMicroEvent(world, active, 'FAILED', 'RIFT RUNNER ESCAPED!');
    return;
  }

  decayThreat(runner, world.players, dt);
  updateEnemyScaling(world, runner, dt);

  const mods = getEffectModifiers(runner);
  if (mods.stunned) {
    runner.vx = 0;
    runner.vy = 0;
    active.x = Math.round(runner.x);
    active.y = Math.round(runner.y);
    return;
  }

  active.weavePhase += dt * 3.1;

  // Compute weighted flee direction away from nearby alive players
  const nearbyPlayers = world.playerSpatialHash.queryRadius(
    runner.x,
    runner.y,
    920
  );
  let fleeX = 0;
  let fleeY = 0;
  let nearestPlayerDist = Infinity;

  for (const p of nearbyPlayers) {
    if (p.dead) continue;
    const dx = runner.x - p.x;
    const dy = runner.y - p.y;
    const dist = Math.hypot(dx, dy);
    if (dist < nearestPlayerDist) {
      nearestPlayerDist = dist;
    }
    const safeDist = Math.max(40, dist);
    const weight = 1 / (safeDist * Math.sqrt(safeDist));
    fleeX += (dx / safeDist) * weight;
    fleeY += (dy / safeDist) * weight;
  }

  // Tangent orbit bias so the crystal goblin races across the arena instead of cornering on a wall
  const radialDist = Math.hypot(runner.x, runner.y) || 1;
  const radX = runner.x / radialDist;
  const radY = runner.y / radialDist;
  const tanX = -radY;
  const tanY = radX;

  let dirX = fleeX;
  let dirY = fleeY;
  const fleeLen = Math.hypot(dirX, dirY);
  if (fleeLen > 1e-6) {
    dirX /= fleeLen;
    dirY /= fleeLen;
    // Playful erratic weave perpendicular to flee heading
    const weave = Math.sin(active.weavePhase) * 0.42;
    const wx = dirX - dirY * weave;
    const wy = dirY + dirX * weave;
    const wLen = Math.hypot(wx, wy) || 1;
    dirX = wx / wLen;
    dirY = wy / wLen;
  } else {
    // Roam briskly along the arena ring when no player is close yet
    dirX = tanX;
    dirY = tanY;
  }

  // Softly steer away from outer arena wall and inner boss crater
  const outerSafe = MAP_RADIUS - 260;
  const innerSafe = BOSS_CRATER_RADIUS + 150;
  if (radialDist > outerSafe) {
    const push = Math.min(1.6, (radialDist - outerSafe) / 140);
    dirX += -radX * push + tanX * 0.65;
    dirY += -radY * push + tanY * 0.65;
  } else if (radialDist < innerSafe) {
    const push = Math.min(1.6, (innerSafe - radialDist) / 140);
    dirX += radX * push + tanX * 0.65;
    dirY += radY * push + tanY * 0.65;
  }

  const finalLen = Math.hypot(dirX, dirY) || 1;
  dirX /= finalLen;
  dirY /= finalLen;

  // Taunted Rift Runner panics and loses escape speed so Tanks can lock it down
  const tauntMul = mods.tauntTargetId ? 0.55 : 1.0;
  const effSpeed = runner.speed * Math.max(0, mods.moveSpeedMul) * tauntMul;

  // Periodic hyperactive Crystal Juke burst when chased closely
  if (
    now >= active.nextJukeAt &&
    nearestPlayerDist <= 540 &&
    !mods.tauntTargetId
  ) {
    active.nextJukeAt = now + cfg.jukeCooldownSec;
    const side = world.random() < 0.5 ? 1 : -1;
    const jukeAngle = Math.atan2(dirY, dirX) + side * 0.95;
    const jukePos = clampToArena(
      runner.x + Math.cos(jukeAngle) * cfg.jukeDistance,
      runner.y + Math.sin(jukeAngle) * cfg.jukeDistance,
      runner.radius,
      MAP_RADIUS - 80
    );
    world.spawnXpOrb({
      x: runner.x,
      y: runner.y,
      value: cfg.trailOrbXp,
    });
    runner.x = jukePos.x;
    runner.y = jukePos.y;
  }

  runner.vx = dirX * effSpeed;
  runner.vy = dirY * effSpeed;

  const clamped = clampToArena(
    runner.x + runner.vx * dt,
    runner.y + runner.vy * dt,
    runner.radius,
    MAP_RADIUS - 40
  );
  runner.x = clamped.x;
  runner.y = clamped.y;

  // Drop breadcrumb XP motes while fleeing
  if (now >= active.nextTrailOrbAt) {
    active.nextTrailOrbAt = now + cfg.trailOrbIntervalSec;
    world.spawnXpOrb({
      x: runner.x,
      y: runner.y,
      value: cfg.trailOrbXp,
    });
  }

  active.x = Math.round(runner.x);
  active.y = Math.round(runner.y);
}

function countAliveEventEnemies(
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

function spawnSwarmFrenzyWave(
  world: GameWorld,
  active: ActiveMicroEventRuntime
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

function updateSwarmFrenzy(
  world: GameWorld,
  active: ActiveMicroEventRuntime
): void {
  const now = world.time;
  const cfg = world.microEventState.config.swarmFrenzy;
  const elapsed = now - active.startedAt;

  if (now >= active.expiresAt) {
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
}

function spawnShrineEliteWave(
  world: GameWorld,
  active: ActiveMicroEventRuntime,
  waveIndex: number
): void {
  const archetypes =
    waveIndex >= 2 ? ['GOLIATH'] : ['BRUISER', 'SPITTER'];
  const baseAngle = world.random() * Math.PI * 2;
  const spawnDist = active.radius + 95;

  archetypes.forEach((archId, idx) => {
    const a = baseAngle + idx * Math.PI + (world.random() - 0.5) * 0.4;
    const pos = clampToArena(
      active.x + Math.cos(a) * spawnDist,
      active.y + Math.sin(a) * spawnDist,
      44,
      MAP_RADIUS - 50
    );
    const elite = world.spawnEnemy(archId, pos);
    elite.aggroRadius = 1150;
    active.spawnedEnemyIds.add(elite.id);
  });
}

function completeOverchargeShrine(
  world: GameWorld,
  active: ActiveMicroEventRuntime
): void {
  const now = world.time;
  const cfg = world.microEventState.config.overchargeShrine;

  const recipients = collectEligibleRewardPlayers(
    world,
    active,
    cfg.rewardRadius
  );

  for (const player of recipients) {
    // 1. Massive Team Overcharge Buff
    addEffect(player, {
      type: 'OVERCHARGE',
      sourceId: active.id,
      magnitude: cfg.teamBuffOverchargeBonus,
      stacks: 1,
      expiresAt: now + cfg.teamBuffDurationSec,
      stackRule: 'MAX',
    });
    addEffect(player, {
      type: 'HASTE',
      sourceId: active.id,
      magnitude: cfg.teamBuffHasteBonus,
      stacks: 1,
      expiresAt: now + cfg.teamBuffDurationSec,
      stackRule: 'MAX',
    });
    addEffect(player, {
      type: 'CDR',
      sourceId: active.id,
      magnitude: cfg.teamBuffCdrBonus,
      stacks: 1,
      expiresAt: now + cfg.teamBuffDurationSec,
      stackRule: 'MAX',
    });
    addEffect(player, {
      type: 'SHIELD',
      sourceId: active.id,
      magnitude: cfg.teamBuffShieldAmount,
      stacks: 1,
      expiresAt: now + cfg.teamBuffDurationSec,
      stackRule: 'STACK',
    });
    applyHeal(world, {
      sourceId: player.id,
      targetId: player.id,
      amount: Math.round(player.maxHp * cfg.teamBuffHealRatio),
      isProc: true,
      procDepth: 1,
    });
    recordFlowAction(world, player, {
      chainGain: 2,
      meterGain: cfg.teamBuffFlowMeterGain,
      now,
    });

    // 2. Guaranteed Role-Signature EPIC Perk Draft
    grantBonusPerkDraft(player, { epicOnly: true }, () => world.random());
  }

  // 3. Shrine Overcharge Discharge: stuns & blasts nearby enemies around the shrine
  const dischargeSourceId = recipients[0]?.id ?? active.id;
  const nearbyEnemies = world.enemySpatialHash.queryRadius(
    active.x,
    active.y,
    cfg.dischargeRadius
  );
  for (const enemy of nearbyEnemies) {
    if (enemy.dead) continue;
    addEffect(enemy, {
      type: 'STUN',
      sourceId: dischargeSourceId,
      magnitude: 1,
      stacks: 1,
      expiresAt: now + cfg.dischargeStunSec,
      stackRule: 'REFRESH',
    });
    applyDamage(world, {
      sourceId: dischargeSourceId,
      targetId: enemy.id,
      amount: cfg.dischargeDamage,
      kind: 'ZONE',
      isProc: true,
      procDepth: 1,
    });
  }

  active.spawnedEnemyIds.clear();
  resolveMicroEvent(
    world,
    active,
    'COMPLETED',
    'TEAM OVERCHARGE + EPIC PERK!'
  );
}

function updateOverchargeShrine(
  world: GameWorld,
  active: ActiveMicroEventRuntime,
  dt: number
): void {
  const now = world.time;
  const cfg = world.microEventState.config.overchargeShrine;

  if (now >= active.expiresAt) {
    cleanupEventEnemies(world, active);
    resolveMicroEvent(world, active, 'FAILED', 'SHRINE OVERCHARGE FAILED');
    return;
  }

  const nearby = world.playerSpatialHash.queryRadius(
    active.x,
    active.y,
    active.radius
  );
  let insideCount = 0;
  for (const player of nearby) {
    if (player.dead) continue;
    if (!player.isBot && isPlayerAfk(player, now)) continue;
    const dx = player.x - active.x;
    const dy = player.y - active.y;
    if (dx * dx + dy * dy <= active.radius * active.radius) {
      insideCount++;
      active.participantIds.add(player.id);
    }
  }
  active.playersInside = insideCount;

  if (insideCount > 0) {
    active.emptyElapsed = 0;
    active.holdElapsed = Math.min(cfg.holdDurationSec, active.holdElapsed + dt);
    // Overtime protection: if defenders are actively holding, don't expire mid-hold
    const holdRemaining = Math.max(0, cfg.holdDurationSec - active.holdElapsed);
    const maxOvertimeCap = active.startedAt + cfg.maxEventDurationSec + cfg.holdDurationSec;
    if (active.expiresAt < now + holdRemaining + 1.5) {
      active.expiresAt = Math.min(maxOvertimeCap, now + holdRemaining + 1.5);
    }
  } else if (active.holdElapsed > 0) {
    active.emptyElapsed += dt;
    if (active.emptyElapsed > cfg.emptyGraceSec) {
      active.holdElapsed = Math.max(
        0,
        active.holdElapsed - cfg.emptyDecayRate * dt
      );
    }
  }

  const progress = Math.max(
    0,
    Math.min(1, active.holdElapsed / Math.max(0.01, cfg.holdDurationSec))
  );
  active.radius =
    Math.round(
      (cfg.startRadius - (cfg.startRadius - cfg.minRadius) * progress) * 10
    ) / 10;

  // Spawn Elite guardian waves at configured hold thresholds
  cfg.eliteSpawnThresholds.forEach((threshold, waveIdx) => {
    if (
      progress >= threshold &&
      !active.triggeredEliteThresholds.has(waveIdx)
    ) {
      active.triggeredEliteThresholds.add(waveIdx);
      spawnShrineEliteWave(world, active, waveIdx);
    }
  });

  if (active.holdElapsed >= cfg.holdDurationSec) {
    completeOverchargeShrine(world, active);
  }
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
      cleanupEventEnemies(world, state.active);
      state.active = null;
    }
    return;
  }

  if (state.active) {
    switch (state.active.kind) {
      case 'RIFT_RUNNER':
        updateRiftRunner(world, state.active, dt);
        break;
      case 'SWARM_FRENZY':
        updateSwarmFrenzy(world, state.active);
        break;
      case 'OVERCHARGE_SHRINE':
        updateOverchargeShrine(world, state.active, dt);
        break;
    }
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

export function getActiveMicroEventXpMultiplier(world: {
  microEventState?: ServerMicroEventState;
}): number {
  const active = world.microEventState?.active;
  if (active && active.kind === 'SWARM_FRENZY') {
    return world.microEventState!.config.swarmFrenzy.xpMultiplier;
  }
  return 1;
}

export function getMicroEventNetState(
  world: GameWorld
): MicroEventNetState | null {
  const state = world.microEventState;
  if (!state) return null;

  if (state.active) {
    const active = state.active;
    const meta = MICRO_EVENT_META[active.kind];
    const remaining = Math.max(
      0,
      Math.round((active.expiresAt - world.time) * 10) / 10
    );

    if (active.kind === 'RIFT_RUNNER') {
      const runner = active.runnerEntityId
        ? world.enemies.get(active.runnerEntityId)
        : undefined;
      const targetHp = runner ? Math.max(0, Math.round(runner.hp)) : 0;
      const targetMaxHp = runner ? Math.max(1, Math.round(runner.maxHp)) : 1;
      const progress = Math.max(0, Math.min(1, 1 - targetHp / targetMaxHp));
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
        targetEnemyId: active.runnerEntityId ?? undefined,
        targetHp,
        targetMaxHp,
      };
    }

    if (active.kind === 'SWARM_FRENZY') {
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
        xpMultiplier: state.config.swarmFrenzy.xpMultiplier,
        killsCount: active.killsCount,
      };
    }

    // OVERCHARGE_SHRINE
    const holdDur = state.config.overchargeShrine.holdDurationSec;
    const progress = Math.max(
      0,
      Math.min(1, active.holdElapsed / Math.max(0.01, holdDur))
    );
    const holdRemaining = Math.max(
      0,
      Math.round((holdDur - active.holdElapsed) * 10) / 10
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
      maxRadius: active.maxRadius,
      minRadius: active.minRadius,
      remaining,
      duration: active.duration,
      progress: Math.round(progress * 1000) / 1000,
      playersInside: active.playersInside,
      holdRemaining,
    };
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

      if (
        active.kind === 'RIFT_RUNNER' &&
        ctx.target.id === active.runnerEntityId
      ) {
        active.participantIds.add(ctx.sourceId);
      } else if (active.kind === 'OVERCHARGE_SHRINE') {
        const dx = ctx.source.x - active.x;
        const dy = ctx.source.y - active.y;
        const engageDist = active.maxRadius + 300;
        if (dx * dx + dy * dy <= engageDist * engageDist) {
          active.participantIds.add(ctx.sourceId);
        }
      }
    },

    onKill(ctx) {
      const active = world.microEventState?.active;
      if (!active || ctx.target.isPlayer) return;
      const enemy = ctx.target as ServerEnemy;

      if (
        active.kind === 'RIFT_RUNNER' &&
        enemy.id === active.runnerEntityId
      ) {
        if (ctx.killer && ctx.killer.isPlayer) {
          active.participantIds.add(ctx.killerId);
        }
        completeRiftRunner(world, active, enemy.x, enemy.y, ctx.killerId);
        return;
      }

      if (active.kind === 'SWARM_FRENZY') {
        active.killsCount++;
        if (ctx.killer && ctx.killer.isPlayer) {
          active.participantIds.add(ctx.killerId);
        }
      }
    },
  };
}
