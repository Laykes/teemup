import {
  BOSS_CRATER_RADIUS,
  MAP_RADIUS,
  MICRO_EVENT_META,
} from '../../../shared/config.js';
import { GLOBAL_XP_CONFIG } from '../../../shared/talents.js';
import { clampToArena } from '../../../shared/sim/movement.js';
import type { MicroEventNetState } from '../../../shared/types.js';
import type { GameWorld } from '../../gameWorld.js';
import { getEffectModifiers } from '../../systems/effectSystem.js';
import { updateEnemyScaling } from '../../systems/enemySystem.js';
import { grantBonusPerkDraft } from '../../systems/perkSystem.js';
import { awardGlobalXp } from '../../systems/talentSystem.js';
import { decayThreat } from '../../systems/threatSystem.js';
import {
  cleanupEventEnemies,
  collectEligibleRewardPlayers,
  resolveMicroEvent,
} from '../shared.js';
import type { MicroEventHandler, RiftRunnerRuntime } from '../types.js';

function completeRiftRunner(
  world: GameWorld,
  active: RiftRunnerRuntime,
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
    awardGlobalXp(player, GLOBAL_XP_CONFIG.microEventBonus);
  }

  active.spawnedEnemyIds.clear();
  resolveMicroEvent(
    world,
    active,
    'COMPLETED',
    'XP FOUNTAIN + FREE PERK DRAFT!'
  );
}

export const riftRunnerHandler: MicroEventHandler<RiftRunnerRuntime> = {
  kind: 'RIFT_RUNNER',
  requiresPostTickSpatialRebuild: true,

  onStart(world, id, pos): RiftRunnerRuntime {
    const cfg = world.microEventState.config.riftRunner;
    const now = world.time;
    const x = Math.round(pos.x);
    const y = Math.round(pos.y);

    const active: RiftRunnerRuntime = {
      id,
      kind: 'RIFT_RUNNER',
      x,
      y,
      radius: 140,
      startedAt: now,
      expiresAt: now + cfg.durationSec,
      duration: cfg.durationSec,
      runnerEntityId: null,
      nextTrailOrbAt: now + cfg.trailOrbIntervalSec,
      nextJukeAt: now + cfg.jukeCooldownSec * 0.65,
      weavePhase: world.random() * Math.PI * 2,
      spawnedEnemyIds: new Set<string>(),
      participantIds: new Set<string>(),
    };

    const runner = world.spawnEnemy('RIFT_RUNNER', { x, y });
    active.runnerEntityId = runner.id;
    active.spawnedEnemyIds.add(runner.id);
    return active;
  },

  onTick(world, active, dt): void {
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
      const weave = Math.sin(active.weavePhase) * 0.42;
      const wx = dirX - dirY * weave;
      const wy = dirY + dirX * weave;
      const wLen = Math.hypot(wx, wy) || 1;
      dirX = wx / wLen;
      dirY = wy / wLen;
    } else {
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
  },

  onDamageDealt(_world, active, ctx): void {
    if (ctx.target.id === active.runnerEntityId) {
      active.participantIds.add(ctx.sourceId);
    }
  },

  onKill(world, active, ctx): void {
    if (ctx.target.id !== active.runnerEntityId) return;
    if (ctx.killer && ctx.killer.isPlayer) {
      active.participantIds.add(ctx.killerId);
    }
    completeRiftRunner(world, active, ctx.target.x, ctx.target.y, ctx.killerId);
  },

  onEnd(world, active): void {
    cleanupEventEnemies(world, active);
  },

  serialize(world, active): MicroEventNetState {
    const meta = MICRO_EVENT_META[active.kind];
    const remaining = Math.max(
      0,
      Math.round((active.expiresAt - world.time) * 10) / 10
    );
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
  },

  isDedicatedMinimapBeaconEnemy(active, enemyId): boolean {
    return active.runnerEntityId === enemyId;
  },
};
