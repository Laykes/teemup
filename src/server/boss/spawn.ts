import { BOSS_CRATER_RADIUS, isBossOrPart } from '../../shared/config.js';
import type { ServerEnemy } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { OMEGA_CORE_BOSS } from './bosses/omegaCore.js';
import {
  computeBossParticipantScale,
  countCraterParticipants,
} from './scaling.js';
import type { BossDefinition } from './types.js';

export function spawnWorldBoss(
  world: GameWorld,
  bossDefinition: BossDefinition = OMEGA_CORE_BOSS
): ServerEnemy {
  for (const [id, enemy] of world.enemies.entries()) {
    if (isBossOrPart(enemy) || Math.hypot(enemy.x, enemy.y) <= BOSS_CRATER_RADIUS) {
      world.enemies.delete(id);
    }
  }

  const participants = Math.max(1, countCraterParticipants(world));
  const scaleMul = computeBossParticipantScale(participants, world.bossConfig);

  const id = world.allocateEntityId('boss');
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
    effectsVersion: 0,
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
  world.bossState.mechanicHint = null;
  world.bossState.attackCompleteAt = 0;
  world.bossState.attackRotationCursor = 0;
  world.bossState.attackPayload = {};
  world.bossState.scheduledActions.length = 0;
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
