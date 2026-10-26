import {
  BOSS_CRATER_RADIUS,
  BOT_SCALING_WEIGHT,
} from '../../shared/config.js';
import { OMEGA_CORE_BOSS } from './bosses/omegaCore.js';
import type { BossDefinition } from './types.js';
import type { GameWorld, ServerEnemy } from '../gameWorld.js';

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
