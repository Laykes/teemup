import { BOSS_CRATER_RADIUS } from '../../shared/config.js';
import type { GameWorld } from '../gameWorld.js';
import { applyDamage } from '../systems/combat.js';
import { decayThreat, selectTarget } from '../systems/threatSystem.js';
import {
  spawnShieldPylons,
  syncBossShieldState,
} from './attacks/coreShieldPylons.js';
import { triggerBossDefeated } from './rewards.js';
import {
  cleanupBossEntities,
  computeBossParticipantScale,
  countCraterParticipants,
} from './scaling.js';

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

  const craterParticipants = countCraterParticipants(world);

  if (craterParticipants > boss.activeParticipants) {
    boss.activeParticipants = craterParticipants;
    const mul = computeBossParticipantScale(
      boss.activeParticipants,
      world.bossConfig
    );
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

  if (world.bossState.scheduledActions.length > 0) {
    const due: typeof world.bossState.scheduledActions = [];
    const remaining: typeof world.bossState.scheduledActions = [];
    for (const action of world.bossState.scheduledActions) {
      if (action.executeAt <= world.time) {
        due.push(action);
      } else {
        remaining.push(action);
      }
    }
    if (due.length > 0) {
      world.bossState.scheduledActions = remaining;
      for (const action of due) {
        action.run(world, boss);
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
      world.bossState.mechanicHint = null;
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
    const attackCount = phaseDef.attackIds.length;
    if (attackCount > 0) {
      const startIdx = world.bossState.attackRotationCursor % attackCount;
      for (let offset = 0; offset < attackCount; offset++) {
        const idx = (startIdx + offset) % attackCount;
        const attackId = phaseDef.attackIds[idx];
        const handler = world.bossState.bossDefinition.attacks[attackId];
        if (!handler) continue;
        const cdUntil = world.bossState.attackCooldowns.get(attackId) ?? 0;
        if (
          world.time >= cdUntil &&
          (!handler.canStart || handler.canStart(world, boss))
        ) {
          const telegraphDuration =
            handler.getTelegraphDuration?.(world) ?? handler.telegraphDuration;
          const cooldown = handler.getCooldown?.(world) ?? handler.cooldown;

          world.bossState.currentAttackId = handler.id;
          world.bossState.mechanicHint = handler.mechanicHint ?? null;
          world.bossState.attackCompleteAt = world.time + telegraphDuration;
          world.bossState.attackCooldowns.set(handler.id, world.time + cooldown);
          world.bossState.attackRotationCursor = (idx + 1) % attackCount;
          world.bossState.nextAttackReadyAt =
            world.time + telegraphDuration + 1.2;
          boss.castDuration = telegraphDuration;
          boss.castUntil = world.bossState.attackCompleteAt;
          boss.vx = 0;
          boss.vy = 0;
          handler.telegraph(world, boss);
          return;
        }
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

export function triggerEnrage(world: GameWorld): void {
  const bossId = world.bossState.bossEntityId ?? 'boss_enrage';

  cleanupBossEntities(world);

  for (const p of world.playerSpatialHash.queryRadius(0, 0, BOSS_CRATER_RADIUS)) {
    if (p.dead) continue;
    if (Math.hypot(p.x, p.y) <= BOSS_CRATER_RADIUS) {
      applyDamage(world, {
        sourceId: bossId,
        targetId: p.id,
        amount: Math.max(
          world.bossConfig.enragePulseDamage,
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
