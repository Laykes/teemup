import {
  BOSS_CONFIG,
  BOSS_CRATER_RADIUS,
  BOSS_MIN_CONTRIBUTION,
  BOT_SCALING_WEIGHT,
  CHAMPION_MAX_STACKS,
  PLAYER_SPAWN_JITTER,
  PLAYER_SPAWN_RADIUS,
  xpForLevel,
} from '../../shared/config.js';
import type { RunPhase, WorldBossState } from '../../shared/types.js';
import {
  spawnShieldPylons,
  syncBossShieldState,
} from '../boss/attacks/coreShieldPylons.js';
import { OMEGA_CORE_BOSS } from '../boss/bosses/omegaCore.js';
import type {
  BossDefinition,
  OnRewardPlayersBatchCallback,
  ServerBossRuntimeState,
} from '../boss/types.js';
import type { GameWorld, ServerEnemy, ServerPlayer } from '../gameWorld.js';
import { applyDamage, registerCombatHook } from './combat.js';
import {
  getPlayerStats,
  grantLevelUp,
  invalidatePlayerStats,
} from './perkSystem.js';
import { decayThreat, selectTarget } from './threatSystem.js';

export function createBossRuntimeState(
  worldConfig?: Partial<typeof BOSS_CONFIG>,
  bossDef: BossDefinition = OMEGA_CORE_BOSS
): ServerBossRuntimeState {
  const runTimerSec = worldConfig?.runTimerSec ?? BOSS_CONFIG.runTimerSec;
  return {
    runPhase: 'FARMING',
    runElapsedSec: 0,
    bossDefinition: bossDef,
    bossEntityId: null,
    bossPhase: 1,
    triggeredPhaseThresholds: new Set<number>(),
    pylonIds: new Set<string>(),
    currentAttackId: null,
    attackCompleteAt: 0,
    attackTargetX: 0,
    attackTargetY: 0,
    attackTargetPlayerId: null,
    attackCooldowns: new Map<string, number>(),
    nextAttackReadyAt: 0,
    countdown: runTimerSec,
    enrageAt: 0,
    hp: 0,
    maxHp: 0,
    shieldActive: false,
    rewardsGrantedForCurrentKill: false,
    rewardCallbackInvoked: false,
    lastQualifiedHumans: [],
  };
}

export function getWorldBossState(world: GameWorld): WorldBossState {
  const s = world.bossState;
  const currentAttack = s.currentAttackId
    ? s.bossDefinition.attacks[s.currentAttackId]?.name ?? s.currentAttackId
    : null;
  return {
    runPhase: s.runPhase,
    name: s.bossDefinition.name,
    hp: s.hp,
    maxHp: s.maxHp,
    bossPhase: s.bossPhase,
    currentAttack,
    countdown: Math.max(0, Math.round(s.countdown * 10) / 10),
    enrageAt: s.enrageAt,
    shieldActive: s.shieldActive,
    activePylonCount: s.pylonIds.size,
  };
}

export function getRequiredBossContribution(world?: GameWorld): number {
  if (
    world?.bossState &&
    world.bossState.maxHp > 0 &&
    world.bossState.maxHp < (world.bossConfig?.baseHp ?? BOSS_CONFIG.baseHp)
  ) {
    const ratio =
      world.bossConfig?.minContributionRatio ?? BOSS_CONFIG.minContributionRatio;
    return Math.round(world.bossState.maxHp * ratio * 1000) / 1000;
  }
  return world?.bossConfig?.minContribution ?? BOSS_MIN_CONTRIBUTION;
}

export function recordBossContribution(
  player: ServerPlayer,
  amount: number
): void {
  if (amount <= 0) return;
  player.bossContribution =
    Math.round(((player.bossContribution ?? 0) + amount) * 1000) / 1000;
}

export function spawnWorldBoss(
  world: GameWorld,
  bossDefinition: BossDefinition = OMEGA_CORE_BOSS
): ServerEnemy {
  for (const [id, enemy] of world.enemies.entries()) {
    if (
      enemy.tier === 'BOSS' ||
      enemy.archetypeId === 'SHIELD_PYLON' ||
      Math.hypot(enemy.x, enemy.y) <= BOSS_CRATER_RADIUS
    ) {
      world.enemies.delete(id);
    }
  }

  let craterParticipants = 0;
  for (const p of world.playerSpatialHash.queryRadius(0, 0, BOSS_CRATER_RADIUS)) {
    if (p.dead) continue;
    if (Math.hypot(p.x, p.y) <= BOSS_CRATER_RADIUS) {
      craterParticipants += p.isBot
        ? (world.bossConfig?.botScalingWeight ?? BOT_SCALING_WEIGHT)
        : 1;
    }
  }

  const participants = Math.max(1, craterParticipants);
  const scaleMul =
    1 + Math.max(0, participants - 1) * world.bossConfig.perParticipantScale;

  const id = `boss_${world.tick}_${Math.floor(world.time * 100)}`;
  const boss: ServerEnemy = {
    id,
    archetypeId: bossDefinition.id,
    tier: 'BOSS',
    name: bossDefinition.name,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    hp: Math.round(bossDefinition.baseHp * scaleMul),
    maxHp: Math.round(bossDefinition.baseHp * scaleMul),
    baseMaxHp: bossDefinition.baseHp,
    radius: bossDefinition.radius,
    speed: bossDefinition.speed,
    damage: Math.round(bossDefinition.meleeDamage * scaleMul),
    baseDamage: bossDefinition.meleeDamage,
    attackCooldown: bossDefinition.meleeCooldown,
    nextAttackAt: 0,
    attackRange: bossDefinition.meleeRange,
    aggroRadius: BOSS_CRATER_RADIUS,
    xpDrop: 0,
    specialKind: 'NONE',
    specialCooldown: 0,
    specialDamage: 0,
    specialRadius: 0,
    telegraphDuration: 0,
    nextSpecialAt: 0,
    castUntil: 0,
    castDuration: 0,
    threatTable: new Map(),
    lastThreatAt: new Map(),
    proximityEnteredAt: new Map(),
    activeParticipants: participants,
    belowParticipantSince: null,
    targetPlayerId: null,
    effects: [],
    effectsDirty: true,
    dead: false,
    isPlayer: false,
    innateDamageTakenMul: 1,
  };

  world.enemies.set(id, boss);
  world.enemySpatialHash.insert(boss);

  world.bossState.runPhase = 'BOSS_FIGHT';
  world.bossState.bossDefinition = bossDefinition;
  world.bossState.bossEntityId = boss.id;
  world.bossState.bossPhase = 1;
  world.bossState.triggeredPhaseThresholds.clear();
  world.bossState.pylonIds.clear();
  world.bossState.currentAttackId = null;
  world.bossState.attackCompleteAt = 0;
  world.bossState.attackCooldowns.clear();
  world.bossState.nextAttackReadyAt = world.time + 2.0;
  world.bossState.enrageAt = world.time + world.bossConfig.enrageSec;
  world.bossState.countdown = world.bossConfig.enrageSec;
  world.bossState.hp = boss.hp;
  world.bossState.maxHp = boss.maxHp;
  world.bossState.shieldActive = false;
  world.bossState.rewardsGrantedForCurrentKill = false;
  world.bossState.rewardCallbackInvoked = false;
  world.bossState.lastQualifiedHumans = [];

  return boss;
}

export function updateWorldBoss(world: GameWorld, dt: number): void {
  syncBossShieldState(world);

  const boss = world.bossState.bossEntityId
    ? world.enemies.get(world.bossState.bossEntityId)
    : undefined;

  if (!boss || boss.dead || boss.hp <= 0) {
    if (world.bossState.runPhase === 'BOSS_FIGHT') {
      triggerBossDefeated(world, world.onRewardPlayersBatch);
    }
    return;
  }

  world.bossState.hp = boss.hp;
  world.bossState.maxHp = boss.maxHp;
  world.bossState.countdown = Math.max(0, world.bossState.enrageAt - world.time);

  if (world.time >= world.bossState.enrageAt) {
    triggerEnrage(world);
    return;
  }

  let craterParticipants = 0;
  for (const p of world.playerSpatialHash.queryRadius(0, 0, BOSS_CRATER_RADIUS)) {
    if (p.dead) continue;
    if (Math.hypot(p.x, p.y) <= BOSS_CRATER_RADIUS) {
      craterParticipants += p.isBot
        ? (world.bossConfig?.botScalingWeight ?? BOT_SCALING_WEIGHT)
        : 1;
    }
  }

  if (craterParticipants > boss.activeParticipants) {
    boss.activeParticipants = craterParticipants;
    const mul =
      1 + Math.max(0, boss.activeParticipants - 1) * world.bossConfig.perParticipantScale;
    const ratio = boss.maxHp > 0 ? boss.hp / boss.maxHp : 1;
    boss.maxHp = Math.round(boss.baseMaxHp * mul);
    boss.hp = Math.max(1, Math.round(boss.maxHp * ratio));
    boss.damage = Math.round(boss.baseDamage * mul);
    world.bossState.hp = boss.hp;
    world.bossState.maxHp = boss.maxHp;
  }

  const hpRatio = boss.hp / Math.max(1, boss.maxHp);
  const sortedPhases = [...world.bossState.bossDefinition.phases].sort(
    (a, b) => b.hpThreshold - a.hpThreshold
  );
  for (const phaseDef of sortedPhases) {
    if (
      phaseDef.phase > 1 &&
      hpRatio <= phaseDef.hpThreshold &&
      !world.bossState.triggeredPhaseThresholds.has(phaseDef.phase)
    ) {
      world.bossState.triggeredPhaseThresholds.add(phaseDef.phase);
      world.bossState.bossPhase = Math.max(world.bossState.bossPhase, phaseDef.phase);
      if (phaseDef.spawnPylonsOnEnter) {
        spawnShieldPylons(
          world,
          boss,
          phaseDef.pylonCount ?? world.bossConfig.pylonCount
        );
      }
    }
  }

  decayThreat(boss, world.players, dt);

  if (world.bossState.currentAttackId) {
    boss.vx = 0;
    boss.vy = 0;
    if (world.time >= world.bossState.attackCompleteAt) {
      const handler =
        world.bossState.bossDefinition.attacks[world.bossState.currentAttackId];
      world.bossState.currentAttackId = null;
      boss.castUntil = 0;
      boss.castDuration = 0;
      handler?.execute(world, boss);
    }
    return;
  }

  if (world.time >= world.bossState.nextAttackReadyAt) {
    const phaseDef =
      world.bossState.bossDefinition.phases.find(
        (p) => p.phase === world.bossState.bossPhase
      ) ?? world.bossState.bossDefinition.phases[0];

    for (const attackId of phaseDef.attackIds) {
      const handler = world.bossState.bossDefinition.attacks[attackId];
      if (!handler) continue;
      const cdUntil = world.bossState.attackCooldowns.get(attackId) ?? 0;
      if (
        world.time >= cdUntil &&
        (!handler.canStart || handler.canStart(world, boss))
      ) {
        world.bossState.currentAttackId = handler.id;
        world.bossState.attackCompleteAt = world.time + handler.telegraphDuration;
        world.bossState.attackCooldowns.set(
          handler.id,
          world.time + handler.cooldown
        );
        world.bossState.nextAttackReadyAt =
          world.time + handler.telegraphDuration + 1.2;
        boss.castDuration = handler.telegraphDuration;
        boss.castUntil = world.bossState.attackCompleteAt;
        boss.vx = 0;
        boss.vy = 0;
        handler.telegraph(world, boss);
        return;
      }
    }
  }

  const target = selectTarget(boss, world.players, world.playerSpatialHash);
  boss.targetPlayerId = target ? target.id : null;

  if (target && Math.hypot(target.x, target.y) <= BOSS_CRATER_RADIUS + 120) {
    const dx = target.x - boss.x;
    const dy = target.y - boss.y;
    const dist = Math.hypot(dx, dy);
    const effSpeed = boss.speed;
    let nextX = boss.x;
    let nextY = boss.y;

    if (dist > boss.radius + target.radius + boss.attackRange * 0.5 && dist > 1e-4) {
      nextX += (dx / dist) * effSpeed * dt;
      nextY += (dy / dist) * effSpeed * dt;
    }

    const maxR = BOSS_CRATER_RADIUS - boss.radius;
    const nextDist = Math.hypot(nextX, nextY);
    if (nextDist > maxR && nextDist > 0) {
      nextX = (nextX / nextDist) * maxR;
      nextY = (nextY / nextDist) * maxR;
    }

    boss.vx = dt > 0 ? (nextX - boss.x) / dt : 0;
    boss.vy = dt > 0 ? (nextY - boss.y) / dt : 0;
    boss.x = nextX;
    boss.y = nextY;

    const attackReach = boss.radius + target.radius + boss.attackRange;
    if (dist <= attackReach && world.time >= boss.nextAttackAt) {
      boss.nextAttackAt = world.time + boss.attackCooldown;
      applyDamage(world, {
        sourceId: boss.id,
        targetId: target.id,
        amount: boss.damage,
        kind: 'ENEMY_MELEE',
      });
    }
  } else {
    const distCenter = Math.hypot(boss.x, boss.y);
    if (distCenter > 10) {
      const effSpeed = boss.speed * 0.5;
      const nx = boss.x - (boss.x / distCenter) * effSpeed * dt;
      const ny = boss.y - (boss.y / distCenter) * effSpeed * dt;
      boss.vx = dt > 0 ? (nx - boss.x) / dt : 0;
      boss.vy = dt > 0 ? (ny - boss.y) / dt : 0;
      boss.x = nx;
      boss.y = ny;
    } else {
      boss.vx = 0;
      boss.vy = 0;
    }
  }
}

export function triggerBossDefeated(
  world: GameWorld,
  onRewardPlayersBatchCallback?: OnRewardPlayersBatchCallback
): ServerPlayer[] {
  if (world.bossState.bossEntityId) {
    world.enemies.delete(world.bossState.bossEntityId);
    world.bossState.bossEntityId = null;
  }
  for (const id of Array.from(world.bossState.pylonIds)) {
    world.enemies.delete(id);
  }
  for (const [id, enemy] of world.enemies.entries()) {
    if (enemy.tier === 'BOSS' || enemy.archetypeId === 'SHIELD_PYLON') {
      world.enemies.delete(id);
    }
  }

  world.bossState.shieldActive = false;
  world.bossState.pylonIds.clear();
  world.bossState.hp = 0;
  world.bossState.currentAttackId = null;
  world.bossState.runPhase = 'VICTORY_COLLAPSE';
  world.bossState.countdown = world.bossConfig.victoryCollapseSec;

  if (!world.bossState.rewardsGrantedForCurrentKill) {
    world.bossState.rewardsGrantedForCurrentKill = true;

    for (let i = 0; i < world.bossConfig.victoryOrbCount; i++) {
      const angle = world.random() * Math.PI * 2;
      const r = world.random() * (BOSS_CRATER_RADIUS * 0.7);
      world.spawnXpOrb({
        x: Math.cos(angle) * r,
        y: Math.sin(angle) * r,
        value: world.bossConfig.victoryOrbXp,
      });
    }

    const reqContrib = getRequiredBossContribution(world);
    const qualifiedHumans: ServerPlayer[] = [];

    for (const player of world.players.values()) {
      if (player.bossContribution >= reqContrib) {
        player.crowns = (player.crowns ?? 0) + 1;
        player.championStacks = Math.min(CHAMPION_MAX_STACKS, player.crowns);
        invalidatePlayerStats(player);
        getPlayerStats(player);

        if (!player.isBot) {
          player.sessionBossTokensEarned =
            (player.sessionBossTokensEarned ?? 0) + world.bossConfig.tokenReward;
          player.sessionSeasonXpEarned =
            (player.sessionSeasonXpEarned ?? 0) + world.bossConfig.seasonXpReward;
          qualifiedHumans.push(player);
        }
      }
    }
    world.bossState.lastQualifiedHumans = qualifiedHumans;
  }

  const cb = onRewardPlayersBatchCallback ?? world.onRewardPlayersBatch;
  if (cb && (!world.bossState.rewardCallbackInvoked || onRewardPlayersBatchCallback)) {
    world.bossState.rewardCallbackInvoked = true;
    cb(world.bossState.lastQualifiedHumans, {
      bossTokens: world.bossConfig.tokenReward,
      seasonXp: world.bossConfig.seasonXpReward,
    });
  }

  return world.bossState.lastQualifiedHumans;
}

export function triggerEnrage(world: GameWorld): void {
  const bossId = world.bossState.bossEntityId ?? 'boss_enrage';

  if (world.bossState.bossEntityId) {
    world.enemies.delete(world.bossState.bossEntityId);
    world.bossState.bossEntityId = null;
  }
  for (const id of Array.from(world.bossState.pylonIds)) {
    world.enemies.delete(id);
  }
  for (const [id, enemy] of world.enemies.entries()) {
    if (enemy.tier === 'BOSS' || enemy.archetypeId === 'SHIELD_PYLON') {
      world.enemies.delete(id);
    }
  }

  world.bossState.pylonIds.clear();
  world.bossState.shieldActive = false;

  for (const p of world.playerSpatialHash.queryRadius(0, 0, BOSS_CRATER_RADIUS)) {
    if (p.dead) continue;
    if (Math.hypot(p.x, p.y) <= BOSS_CRATER_RADIUS) {
      applyDamage(world, {
        sourceId: bossId,
        targetId: p.id,
        amount: Math.max(
          BOSS_CONFIG.enragePulseDamage,
          p.hp + p.maxHp * 10
        ),
        kind: 'ZONE',
        isProc: true,
        procDepth: 1,
      });
    }
  }

  world.bossState.runPhase = 'DEFEAT_COLLAPSE';
  world.bossState.countdown = world.bossConfig.defeatCollapseSec;
  world.bossState.currentAttackId = 'ENRAGE_VOID_PULSE';
  world.bossState.hp = 0;
}

export function resetArenaForNextRun(world: GameWorld): void {
  world.enemies.clear();
  world.projectiles.clear();
  world.zones.clear();
  world.xpOrbs.clear();

  for (const [archId, count] of world.targetArchetypeCounts.entries()) {
    for (let i = 0; i < count; i++) {
      world.spawnEnemy(archId);
    }
  }

  for (const player of world.players.values()) {
    const pos = world.randomOuterRingPosition(
      PLAYER_SPAWN_RADIUS - PLAYER_SPAWN_JITTER,
      PLAYER_SPAWN_RADIUS + PLAYER_SPAWN_JITTER
    );
    player.x = pos.x;
    player.y = pos.y;
    player.vx = 0;
    player.vy = 0;
    player.dashVx = 0;
    player.dashVy = 0;
    player.dashUntil = 0;
    player.dead = false;
    player.respawnAt = 0;
    player.level = 1;
    player.xp = 0;
    player.xpToNext = xpForLevel(1);
    player.bossContribution = 0;
    player.activePerks = {};
    player.perkHistory = [];
    player.pendingDrafts = [];
    player.effects = [];
    player.effectsDirty = true;
    player.cd1Until = 0;
    player.cd2Until = 0;
    player.tetherTargetId = undefined;
    player.thornsStoredDamage = 0;
    player.championStacks = Math.min(CHAMPION_MAX_STACKS, player.crowns ?? 0);
    invalidatePlayerStats(player);
    getPlayerStats(player);
    player.hp = player.maxHp;

    if (player.championStacks > 0) {
      grantLevelUp(player, 1, () => world.random());
    }
  }

  world.bossState.runPhase = 'FARMING';
  world.bossState.runElapsedSec = 0;
  world.bossState.bossEntityId = null;
  world.bossState.bossPhase = 1;
  world.bossState.triggeredPhaseThresholds.clear();
  world.bossState.pylonIds.clear();
  world.bossState.currentAttackId = null;
  world.bossState.attackCompleteAt = 0;
  world.bossState.attackCooldowns.clear();
  world.bossState.countdown = world.bossConfig.runTimerSec;
  world.bossState.enrageAt = 0;
  world.bossState.hp = 0;
  world.bossState.maxHp = 0;
  world.bossState.shieldActive = false;
  world.bossState.rewardsGrantedForCurrentKill = false;
  world.bossState.rewardCallbackInvoked = false;
  world.bossState.lastQualifiedHumans = [];

  world.rebuildSpatialHashes();
}

export function updateRunState(world: GameWorld, dt: number): void {
  switch (world.bossState.runPhase) {
    case 'FARMING': {
      world.bossState.runElapsedSec =
        Math.round((world.bossState.runElapsedSec + dt) * 10000) / 10000;
      world.bossState.countdown = Math.max(
        0,
        world.bossConfig.runTimerSec - world.bossState.runElapsedSec
      );

      let avgLevel = 0;
      if (world.players.size > 0) {
        let sum = 0;
        for (const p of world.players.values()) {
          sum += p.level;
        }
        avgLevel = sum / world.players.size;
      }

      if (
        world.bossState.runElapsedSec >= world.bossConfig.runTimerSec ||
        (world.players.size > 0 && avgLevel >= world.bossConfig.avgLevelTrigger)
      ) {
        world.bossState.runPhase = 'BOSS_INCOMING';
        world.bossState.countdown = world.bossConfig.announceSec;
      }
      break;
    }

    case 'BOSS_INCOMING': {
      world.bossState.countdown = Math.max(
        0,
        Math.round((world.bossState.countdown - dt) * 10000) / 10000
      );
      if (world.bossState.countdown <= 0) {
        spawnWorldBoss(world, world.bossState.bossDefinition);
      }
      break;
    }

    case 'BOSS_FIGHT': {
      updateWorldBoss(world, dt);
      break;
    }

    case 'VICTORY_COLLAPSE': {
      world.bossState.countdown = Math.max(
        0,
        Math.round((world.bossState.countdown - dt) * 10000) / 10000
      );
      if (world.bossState.countdown <= 0) {
        resetArenaForNextRun(world);
      }
      break;
    }

    case 'DEFEAT_COLLAPSE': {
      world.bossState.countdown = Math.max(
        0,
        Math.round((world.bossState.countdown - dt) * 10000) / 10000
      );
      if (world.bossState.countdown <= 0) {
        resetArenaForNextRun(world);
      }
      break;
    }
  }
}

export function registerBossCombatHook(): void {
  registerCombatHook('bossSystem', {
    onDamageDealt(ctx) {
      if (ctx.source?.isPlayer && !ctx.target.isPlayer) {
        const player = ctx.source as ServerPlayer;
        const enemy = ctx.target as ServerEnemy;
        const dealt = ctx.hpDamage + ctx.absorbed;
        if (dealt > 0) {
          if (enemy.tier === 'BOSS' || enemy.archetypeId === 'OMEGA_CORE') {
            recordBossContribution(player, dealt);
          } else if (enemy.archetypeId === 'SHIELD_PYLON') {
            recordBossContribution(
              player,
              dealt * BOSS_CONFIG.pylonContributionMultiplier
            );
          }
        }
      }
    },

    onDamageTaken(ctx) {
      if (ctx.target.isPlayer && ctx.source && !ctx.source.isPlayer) {
        const player = ctx.target as ServerPlayer;
        const enemy = ctx.source as ServerEnemy;
        const taken = ctx.hpDamage + ctx.absorbed;
        if (
          taken > 0 &&
          (enemy.tier === 'BOSS' || enemy.archetypeId === 'OMEGA_CORE')
        ) {
          recordBossContribution(player, taken);
        }
      }
    },

    onHealApplied(ctx) {
      if (
        ctx.source?.isPlayer &&
        ctx.target.isPlayer &&
        ctx.effectiveHeal > 0
      ) {
        const sourcePlayer = ctx.source as ServerPlayer;
        const targetInCrater =
          Math.hypot(ctx.target.x, ctx.target.y) <= BOSS_CRATER_RADIUS;
        const sourceInCrater =
          Math.hypot(ctx.source.x, ctx.source.y) <= BOSS_CRATER_RADIUS;
        if (targetInCrater || sourceInCrater) {
          recordBossContribution(sourcePlayer, ctx.effectiveHeal);
        }
      }
    },

    onKill(ctx) {
      if (!ctx.target.isPlayer) {
        const enemy = ctx.target as ServerEnemy;
        const gw = ctx.world as unknown as GameWorld;
        if (enemy.archetypeId === 'SHIELD_PYLON' && gw.bossState) {
          gw.bossState.pylonIds.delete(enemy.id);
          syncBossShieldState(gw);
        }
        if (
          (enemy.tier === 'BOSS' ||
            (gw.bossState && enemy.id === gw.bossState.bossEntityId)) &&
          gw.bossState
        ) {
          triggerBossDefeated(gw, gw.onRewardPlayersBatch);
        }
      }
    },
  });
}

