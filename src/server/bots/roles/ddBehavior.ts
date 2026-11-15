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

export function executeDdBehavior(
  perception: BotPerception,
  decision: BotBrainDecision,
  anchorAlly: ServerPlayer | null,
  orbitClockwise?: boolean
): RoleActionResult {
  const { self } = perception;
  const cfg = ROLE_CONFIGS.DD;
  const maxRange = cfg.ability1.projectileSpeed * cfg.ability1.projectileTtl;

  const target: ServerEnemy | null =
    decision.targetEnemy ?? perception.nearestEnemy?.enemy ?? null;

  if (!target) {
    const move = anchorAlly
      ? arrive(
          self.x,
          self.y,
          anchorAlly.x,
          anchorAlly.y,
          BOT_CONFIG.buddyTargetDist,
          BOT_CONFIG.buddyMaxDist
        )
      : { x: 0, y: 0 };
    return {
      desiredMove: move,
      aimDir: { x: self.aimX, y: self.aimY },
      ability1: false,
      ability2: false,
      targetDist: 0,
    };
  }

  const rawDist = Math.hypot(target.x - self.x, target.y - self.y);
  const leadTime = Math.min(
    0.25,
    rawDist / Math.max(1, cfg.ability1.projectileSpeed)
  );
  const leadX = target.x + target.vx * leadTime;
  const leadY = target.y + target.vy * leadTime;
  const aimDir = normalizeVec(leadX - self.x, leadY - self.y);

  let desiredMove: Vec2;
  if (rawDist < BOT_CONFIG.ddMinRange) {
    // Kite away while strafing slightly
    const away = flee(self.x, self.y, target.x, target.y);
    desiredMove = normalizeVec(away.x * 0.85 - away.y * 0.25, away.y * 0.85 + away.x * 0.25);
  } else {
    desiredMove = orbit(
      self.x,
      self.y,
      target.x,
      target.y,
      BOT_CONFIG.ddPreferredRange,
      orbitClockwise ?? (self.id.charCodeAt(self.id.length - 1) & 1) === 0
    );
  }

  const ability1 = rawDist <= maxRange * 0.92;

  // Dash + Shadow Mine when dodging a hazard or when an enemy closes into mine range
  const closeEnemyForMine =
    rawDist <= cfg.ability2.radius + target.radius + 10;
  const ability2 = decision.state === 'DODGE' || closeEnemyForMine;

  return {
    desiredMove,
    aimDir: aimDir.x === 0 && aimDir.y === 0 ? { x: 1, y: 0 } : aimDir,
    ability1,
    ability2,
    targetDist: rawDist,
  };
}
