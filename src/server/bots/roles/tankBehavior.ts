import { BOT_CONFIG, ROLE_CONFIGS } from '../../../shared/config.js';
import type { ServerEnemy, ServerPlayer } from '../../entities.js';
import type { BotBrainDecision } from '../brain.js';
import type { BotPerception } from '../perception.js';
import { arrive, normalizeVec, seek, type Vec2 } from '../steering.js';

export interface RoleActionResult {
  desiredMove: Vec2;
  aimDir: Vec2;
  ability1: boolean;
  ability2: boolean;
  targetDist: number;
}

export function resolveLivingTargetEnemy(
  decision: BotBrainDecision,
  perception: BotPerception
): ServerEnemy | null {
  const decided = decision.targetEnemy;
  if (decided && !decided.dead && decided.hp > 0) {
    return decided;
  }
  const nearest = perception.nearestEnemy?.enemy ?? null;
  if (nearest && !nearest.dead && nearest.hp > 0) {
    return nearest;
  }
  return null;
}

export function executeTankBehavior(
  perception: BotPerception,
  decision: BotBrainDecision,
  anchorAlly: ServerPlayer | null
): RoleActionResult {
  const { self, enemies, allies } = perception;
  const cfg = ROLE_CONFIGS.TANK;
  const target = resolveLivingTargetEnemy(decision, perception);

  if (!target) {
    return {
      desiredMove: { x: 0, y: 0 },
      aimDir: { x: self.aimX, y: self.aimY },
      ability1: false,
      ability2: false,
      targetDist: 0,
    };
  }

  const dx = target.x - self.x;
  const dy = target.y - self.y;
  const distToTarget = Math.hypot(dx, dy);
  const aimDir = normalizeVec(dx, dy);

  // Determine group center or protected ally to stand between enemy and group
  const nonAfkAlly = allies.find((a) => !a.isAfk)?.player ?? null;
  const protectedAlly = anchorAlly ?? decision.targetAlly ?? nonAfkAlly;

  let desiredMove: Vec2;
  if (protectedAlly && protectedAlly.id !== self.id) {
    const enemyToAllyX = protectedAlly.x - target.x;
    const enemyToAllyY = protectedAlly.y - target.y;
    const enemyToAllyDist = Math.hypot(enemyToAllyX, enemyToAllyY);

    if (enemyToAllyDist > 1e-4) {
      const interceptDist = Math.min(
        BOT_CONFIG.tankInterceptDist,
        enemyToAllyDist * 0.45
      );
      const goalX = target.x + (enemyToAllyX / enemyToAllyDist) * interceptDist;
      const goalY = target.y + (enemyToAllyY / enemyToAllyDist) * interceptDist;
      desiredMove = arrive(self.x, self.y, goalX, goalY, 18, 90);
    } else {
      desiredMove = seek(self.x, self.y, target.x, target.y);
    }
  } else {
    const meleeStop = self.radius + target.radius + 20;
    desiredMove = arrive(self.x, self.y, target.x, target.y, meleeStop, 100);
  }

  const ability1 = distToTarget <= cfg.ability1.coneRange + target.radius;

  // Use Magnet-Spott (Ability 2) on Elites, enemies targeting allies, or multi-enemy packs
  let enemiesInTauntRadius = 0;
  let shouldTaunt = false;
  for (const { enemy, dist } of enemies) {
    if (dist <= cfg.ability2.radius) {
      enemiesInTauntRadius++;
      const isUntauntedElite =
        (enemy.tier === 'MEDIUM' ||
          enemy.tier === 'LARGE' ||
          enemy.tier === 'BOSS') &&
        enemy.targetPlayerId !== self.id;
      const attacksAlly =
        enemy.targetPlayerId !== null && enemy.targetPlayerId !== self.id;
      if (isUntauntedElite || attacksAlly) {
        shouldTaunt = true;
      }
    }
  }

  if (
    enemiesInTauntRadius >= 2 ||
    (enemiesInTauntRadius >= 1 && perception.selfHpRatio < 0.85)
  ) {
    shouldTaunt = true;
  }

  return {
    desiredMove,
    aimDir: aimDir.x === 0 && aimDir.y === 0 ? { x: 1, y: 0 } : aimDir,
    ability1,
    ability2: shouldTaunt,
    targetDist: distToTarget,
  };
}
