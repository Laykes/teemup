import { BOT_CONFIG, ROLE_CONFIGS } from '../../../shared/config.js';
import type { ServerEnemy, ServerPlayer } from '../../entities.js';
import type { BotBrainDecision } from '../brain.js';
import type { BotPerception } from '../perception.js';
import {
  arrive,
  flee,
  normalizeVec,
  orbit,
  type Vec2,
} from '../steering.js';
import type { RoleActionResult } from './tankBehavior.js';

export function executeHealBehavior(
  perception: BotPerception,
  decision: BotBrainDecision,
  anchorAlly: ServerPlayer | null,
  orbitClockwise?: boolean
): RoleActionResult {
  const { self, allies, enemies } = perception;
  const cfg = ROLE_CONFIGS.HEAL;
  const maxBoltRange = cfg.ability1.projectileSpeed * cfg.ability1.projectileTtl;

  // 1. Prioritize injured allies within bolt range
  let healTarget: ServerPlayer | null = null;
  let lowestRatio = 0.92;

  if (
    decision.targetAlly &&
    !decision.targetAlly.dead &&
    decision.targetAlly.maxHp > 0
  ) {
    const ratio = decision.targetAlly.hp / decision.targetAlly.maxHp;
    if (ratio < lowestRatio) {
      lowestRatio = ratio;
      healTarget = decision.targetAlly;
    }
  }

  for (const a of allies) {
    if (a.isAfk) continue;
    if (a.dist <= maxBoltRange * 1.1 && a.hpRatio < lowestRatio) {
      lowestRatio = a.hpRatio;
      healTarget = a.player;
    }
  }

  const enemyTarget: ServerEnemy | null =
    decision.targetEnemy ?? perception.nearestEnemy?.enemy ?? null;

  let desiredMove: Vec2 = { x: 0, y: 0 };
  let aimDir: Vec2 = { x: self.aimX, y: self.aimY };
  let ability1 = false;
  let targetDist = 0;

  if (healTarget) {
    const leadT = Math.min(
      0.25,
      Math.hypot(healTarget.x - self.x, healTarget.y - self.y) /
        Math.max(1, cfg.ability1.projectileSpeed)
    );
    const tx = healTarget.x + healTarget.vx * leadT;
    const ty = healTarget.y + healTarget.vy * leadT;
    targetDist = Math.hypot(tx - self.x, ty - self.y);
    aimDir = normalizeVec(tx - self.x, ty - self.y);
    ability1 = targetDist <= maxBoltRange * 0.95;

    // Move closer to injured ally if too far, while keeping safe distance from nearest enemy
    desiredMove = arrive(
      self.x,
      self.y,
      healTarget.x,
      healTarget.y,
      140,
      260
    );
  } else if (enemyTarget) {
    const leadT = Math.min(
      0.25,
      Math.hypot(enemyTarget.x - self.x, enemyTarget.y - self.y) /
        Math.max(1, cfg.ability1.projectileSpeed)
    );
    const tx = enemyTarget.x + enemyTarget.vx * leadT;
    const ty = enemyTarget.y + enemyTarget.vy * leadT;
    targetDist = Math.hypot(tx - self.x, ty - self.y);
    aimDir = normalizeVec(tx - self.x, ty - self.y);
    ability1 = targetDist <= maxBoltRange * 0.92;

    if (targetDist < BOT_CONFIG.healMinRange) {
      desiredMove = flee(self.x, self.y, enemyTarget.x, enemyTarget.y);
    } else {
      desiredMove = orbit(
        self.x,
        self.y,
        enemyTarget.x,
        enemyTarget.y,
        BOT_CONFIG.healPreferredRange,
        orbitClockwise ?? true
      );
    }
  } else if (anchorAlly) {
    desiredMove = arrive(
      self.x,
      self.y,
      anchorAlly.x,
      anchorAlly.y,
      BOT_CONFIG.buddyTargetDist,
      BOT_CONFIG.buddyMaxDist
    );
  }

  // Keep distance from any very close enemy even while healing an ally
  if (perception.nearestEnemy && perception.nearestEnemy.dist < BOT_CONFIG.healMinRange) {
    const away = flee(
      self.x,
      self.y,
      perception.nearestEnemy.enemy.x,
      perception.nearestEnemy.enemy.y
    );
    desiredMove = normalizeVec(
      desiredMove.x * 0.4 + away.x * 0.85,
      desiredMove.y * 0.4 + away.y * 0.85
    );
  }

  // Ability 2 (Overcharge-Aura): Trigger when self or nearby allies take damage or engage in group combat
  let injuredInAura = perception.selfHpRatio <= BOT_CONFIG.overchargeGroupHpRatio ? 1 : 0;
  let alliesInAura = 0;
  for (const a of allies) {
    if (a.isAfk) continue;
    if (a.dist <= cfg.ability2.radius) {
      alliesInAura++;
      if (a.hpRatio <= BOT_CONFIG.overchargeGroupHpRatio) {
        injuredInAura++;
      }
    }
  }

  const inCombat = enemies.some((e) => e.dist <= 450);
  const ability2 =
    injuredInAura >= 1 || (alliesInAura >= 1 && inCombat);

  return {
    desiredMove,
    aimDir: aimDir.x === 0 && aimDir.y === 0 ? { x: 1, y: 0 } : aimDir,
    ability1,
    ability2,
    targetDist,
  };
}
