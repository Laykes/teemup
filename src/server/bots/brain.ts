import { BOT_CONFIG } from '../../shared/config.js';
import type { ServerEnemy, ServerPlayer } from '../entities.js';
import { isLeavingAfkBuddy, type BotPerception } from './perception.js';

export type BotState =
  | 'ROAM'
  | 'FOLLOW_BUDDY'
  | 'ENGAGE'
  | 'KITE'
  | 'DODGE'
  | 'SUPPORT_ALLY'
  | 'COLLECT_ORBS'
  | 'RETREAT';

export interface BotBrainContext {
  currentState?: BotState;
  buddy?: ServerPlayer | null;
  buddyIsAfk?: boolean;
  squadLeader?: ServerPlayer | null;
  inBossFight?: boolean;
}

export interface BotBrainDecision {
  state: BotState;
  targetEnemy: ServerEnemy | null;
  targetAlly: ServerPlayer | null;
  scores: Record<BotState, number>;
}

export function evaluateBotBrain(
  perception: BotPerception,
  context: BotBrainContext = {}
): BotBrainDecision {
  const { self, selfHpRatio, enemies, allies, nearestHazardInside, nearestOrb } =
    perception;
  const buddyIsAfk =
    Boolean(context.buddyIsAfk) ||
    Boolean(
      context.buddy &&
        (perception.nearestAfkHuman?.player.id === context.buddy.id ||
          allies.some((a) => a.player.id === context.buddy!.id && a.isAfk))
    );
  const activeBuddy =
    context.buddy && !context.buddy.dead && !buddyIsAfk ? context.buddy : null;
  const followTarget = activeBuddy
    ? activeBuddy
    : context.squadLeader &&
        context.squadLeader.id !== self.id &&
        !context.squadLeader.dead
      ? context.squadLeader
      : null;

  const scores: Record<BotState, number> = {
    ROAM: 20,
    FOLLOW_BUDDY: 0,
    ENGAGE: 0,
    KITE: 0,
    DODGE: 0,
    SUPPORT_ALLY: 0,
    COLLECT_ORBS: 0,
    RETREAT: 0,
  };

  let targetEnemy: ServerEnemy | null = perception.nearestEnemy?.enemy ?? null;
  let targetAlly: ServerPlayer | null = null;

  // 1. DODGE: Highest priority when inside a telegraph HazardZone
  if (nearestHazardInside) {
    scores.DODGE = 100;
  }

  // 2. RETREAT: Low HP (or recovering in RETREAT while enemies are still close)
  const isRecoveringRetreat =
    context.currentState === 'RETREAT' &&
    selfHpRatio < BOT_CONFIG.reengageHpRatio &&
    enemies.length > 0;
  if (selfHpRatio <= BOT_CONFIG.retreatHpRatio || isRecoveringRetreat) {
    scores.RETREAT = 92;
  }

  // 3. FOLLOW_BUDDY catch-up when far from buddy/leader
  const distToFollow = followTarget
    ? Math.hypot(followTarget.x - self.x, followTarget.y - self.y)
    : 0;
  if (followTarget) {
    if (distToFollow > 320) {
      scores.FOLLOW_BUDDY = 84;
    } else if (distToFollow > BOT_CONFIG.buddyTargetDist) {
      scores.FOLLOW_BUDDY = 48;
    } else {
      scores.FOLLOW_BUDDY = 32;
    }
  }

  // 4. SUPPORT_ALLY: Role-specific ally assistance
  if (self.role === 'HEAL') {
    let mostInjured: ServerPlayer | null = null;
    let lowestRatio = BOT_CONFIG.supportAllyHpRatio;

    if (
      activeBuddy &&
      activeBuddy.maxHp > 0 &&
      activeBuddy.hp / activeBuddy.maxHp <= BOT_CONFIG.supportAllyHpRatio
    ) {
      mostInjured = activeBuddy;
      lowestRatio = activeBuddy.hp / activeBuddy.maxHp;
    }

    for (const a of allies) {
      if (a.isAfk) continue;
      if (a.hpRatio <= lowestRatio) {
        lowestRatio = a.hpRatio;
        mostInjured = a.player;
      }
    }

    if (mostInjured) {
      targetAlly = mostInjured;
      scores.SUPPORT_ALLY = 76 + (1 - lowestRatio) * 18;
    }
  } else if (self.role === 'TANK') {
    // Tank supports ally/buddy by intercepting enemies targeting non-TANK allies
    const threatenedAlly = allies.find(
      (a) =>
        !a.isAfk &&
        a.player.role !== 'TANK' &&
        enemies.some(
          (e) =>
            e.dist <= BOT_CONFIG.engageRadius &&
            e.enemy.targetPlayerId === a.player.id
        )
    );
    if (threatenedAlly) {
      targetAlly = threatenedAlly.player;
      const threateningEnemy = enemies.find(
        (e) => e.enemy.targetPlayerId === threatenedAlly.player.id
      );
      if (threateningEnemy) {
        targetEnemy = threateningEnemy.enemy;
      }
      scores.SUPPORT_ALLY = 77;
    }
  } else if (self.role === 'DD' && activeBuddy) {
    // DD supports TANK buddy when TANK pulls a MEDIUM/LARGE enemy
    const buddyEnemy = enemies.find(
      (e) =>
        e.dist <= BOT_CONFIG.engageRadius &&
        (e.enemy.targetPlayerId === activeBuddy.id ||
          e.enemy.threatTable.has(activeBuddy.id))
    );
    if (buddyEnemy) {
      targetEnemy = buddyEnemy.enemy;
      targetAlly = activeBuddy;
      scores.SUPPORT_ALLY = 75;
    }
  }

  // 5. ENGAGE & KITE
  const engageable = enemies.filter((e) => {
    const maxRange =
      e.enemy.archetypeId === 'RIFT_RUNNER'
        ? BOT_CONFIG.engageRadius + 240
        : BOT_CONFIG.engageRadius;
    if (e.dist > maxRange) return false;
    if (
      followTarget &&
      Math.hypot(e.enemy.x - followTarget.x, e.enemy.y - followTarget.y) > 380 &&
      e.enemy.archetypeId !== 'RIFT_RUNNER'
    ) {
      return false;
    }
    return true;
  });

  if (engageable.length > 0) {
    targetEnemy = selectRoleTargetEnemy(self, engageable, followTarget);
    const targetDist = Math.hypot(
      targetEnemy.x - self.x,
      targetEnemy.y - self.y
    );

    if (
      (self.role === 'DD' && targetDist < BOT_CONFIG.ddMinRange) ||
      (self.role === 'HEAL' && targetDist < BOT_CONFIG.healMinRange)
    ) {
      scores.KITE = 73;
    } else {
      scores.ENGAGE = 68;
    }
  }

  // 6. COLLECT_ORBS
  if (nearestOrb && nearestOrb.dist <= BOT_CONFIG.orbSearchRadius) {
    const orbSafeFromFollow =
      !followTarget ||
      Math.hypot(
        nearestOrb.orb.x - followTarget.x,
        nearestOrb.orb.y - followTarget.y
      ) <=
        BOT_CONFIG.buddyMaxDist + 180;
    if (orbSafeFromFollow) {
      scores.COLLECT_ORBS =
        56 + Math.max(0, 1 - nearestOrb.dist / BOT_CONFIG.orbSearchRadius) * 10;
    }
  }

  // 7. Abandon AFK humans (leave their XP share radius when not bound to an active human)
  const leavingAfk = isLeavingAfkBuddy({
    hasActiveHumanAnchor: activeBuddy !== null,
    inBossFight: Boolean(context.inBossFight),
    nearestAfkHuman: perception.nearestAfkHuman,
  });
  if (leavingAfk) {
    scores.ROAM = 86;
  }

  let bestState: BotState = 'ROAM';
  let bestScore = scores.ROAM;
  const stateOrder: BotState[] = [
    'DODGE',
    'RETREAT',
    'ROAM',
    'FOLLOW_BUDDY',
    'SUPPORT_ALLY',
    'KITE',
    'ENGAGE',
    'COLLECT_ORBS',
  ];

  for (const state of stateOrder) {
    if (scores[state] > bestScore) {
      bestScore = scores[state];
      bestState = state;
    }
  }

  return {
    state: bestState,
    targetEnemy,
    targetAlly,
    scores,
  };
}

function selectRoleTargetEnemy(
  self: ServerPlayer,
  candidates: BotPerception['enemies'],
  followTarget: ServerPlayer | null
): ServerEnemy {
  if (self.role === 'TANK') {
    // TANK prioritizes Rift Runner, untaunted MEDIUM/LARGE elites, or enemies attacking allies
    let best = candidates[0].enemy;
    let bestWeight = -Infinity;
    for (const { enemy, dist } of candidates) {
      let w = -dist * 0.2;
      if (enemy.archetypeId === 'RIFT_RUNNER') w += 210;
      else if (enemy.tier === 'LARGE' || enemy.tier === 'BOSS') w += 180;
      else if (enemy.tier === 'MEDIUM') w += 110;
      if (enemy.targetPlayerId && enemy.targetPlayerId !== self.id) w += 140;
      if (
        followTarget &&
        enemy.targetPlayerId === followTarget.id
      ) {
        w += 160;
      }
      if (w > bestWeight) {
        bestWeight = w;
        best = enemy;
      }
    }
    return best;
  }

  if (self.role === 'DD') {
    // DD prioritizes Rift Runner, Tank's target, or low-HP enemies
    let best = candidates[0].enemy;
    let bestWeight = -Infinity;
    for (const { enemy, dist } of candidates) {
      const hpRatio = enemy.maxHp > 0 ? enemy.hp / enemy.maxHp : 1;
      let w = -dist * 0.25 + (1 - hpRatio) * 140;
      if (enemy.archetypeId === 'RIFT_RUNNER') {
        w += 260;
      }
      if (
        followTarget &&
        (enemy.targetPlayerId === followTarget.id ||
          enemy.threatTable.has(followTarget.id))
      ) {
        w += 150;
      }
      if (enemy.effects.some((e) => e.type === 'TAUNT' || e.type === 'MARK')) {
        w += 90;
      }
      if (w > bestWeight) {
        bestWeight = w;
        best = enemy;
      }
    }
    return best;
  }

  const riftRunner = candidates.find(
    (c) => c.enemy.archetypeId === 'RIFT_RUNNER'
  );
  if (riftRunner) return riftRunner.enemy;

  return candidates[0].enemy;
}
