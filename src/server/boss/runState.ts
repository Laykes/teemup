import {
  CHAMPION_MAX_STACKS,
  PLAYER_SPAWN_JITTER,
  PLAYER_SPAWN_RADIUS,
  xpForLevel,
} from '../../shared/config.js';
import type { GameWorld } from '../gameWorld.js';
import {
  applyRunStartBoosts,
  getPlayerStats,
  grantChampionBlessingDraftIfEligible,
  invalidatePlayerStats,
  sanitizePendingDrafts,
} from '../systems/perkSystem.js';
import { updateWorldBoss } from './ai.js';
import { spawnWorldBoss } from './spawn.js';

export interface ResetArenaOptions {
  preserveProgression?: boolean;
}

export function resetArenaForNextRun(
  world: GameWorld,
  options?: ResetArenaOptions
): void {
  const preserveProgression =
    options?.preserveProgression ??
    world.bossState.runPhase === 'VICTORY_COLLAPSE';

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
    player.bossContribution = 0;
    player.effects = [];
    player.effectsDirty = true;
    player.cd1Until = 0;
    player.cd2Until = 0;
    player.tetherTargetId = undefined;
    player.thornsStoredDamage = 0;
    player.championStacks = Math.min(CHAMPION_MAX_STACKS, player.crowns ?? 0);

    if (!preserveProgression) {
      player.level = 1;
      player.xp = 0;
      player.xpToNext = xpForLevel(1);
      player.activePerks = {};
      player.perkHistory = [];
      player.pendingDrafts = [];
      player.bonusPerkCount = 0;
      player.championPerkGranted = false;
    } else {
      player.xpToNext = xpForLevel(player.level);
      sanitizePendingDrafts(player, () => world.random());
    }

    if (!player.isBot) {
      if (player.userId && world.consumePlayerRunBoosts) {
        player.activeRunBoosts = world.consumePlayerRunBoosts(player.userId);
      } else {
        player.activeRunBoosts = [];
      }
      if (player.userId && world.resolvePlayerCosmetics) {
        const cosmetics = world.resolvePlayerCosmetics(player.userId);
        if (cosmetics) {
          player.equippedSkin = cosmetics.equippedSkin;
          player.equippedTrail = cosmetics.equippedTrail;
        }
      }
      applyRunStartBoosts(player, () => world.random());
    } else {
      invalidatePlayerStats(player);
      getPlayerStats(player);
      player.hp = player.maxHp;
    }

    grantChampionBlessingDraftIfEligible(player, () => world.random());
  }

  if (preserveProgression) {
    let avgLevel = 0;
    if (world.players.size > 0) {
      let sum = 0;
      for (const p of world.players.values()) {
        sum += p.level;
      }
      avgLevel = sum / world.players.size;
    }
    world.bossState.avgLevelTrigger = Math.max(
      world.bossConfig.avgLevelTrigger,
      Math.floor(avgLevel) + 3
    );
  } else {
    world.bossState.avgLevelTrigger = world.bossConfig.avgLevelTrigger;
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
        (world.players.size > 0 && avgLevel >= world.bossState.avgLevelTrigger)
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
        resetArenaForNextRun(world, { preserveProgression: true });
      }
      break;
    }

    case 'DEFEAT_COLLAPSE': {
      world.bossState.countdown = Math.max(
        0,
        Math.round((world.bossState.countdown - dt) * 10000) / 10000
      );
      if (world.bossState.countdown <= 0) {
        resetArenaForNextRun(world, { preserveProgression: false });
      }
      break;
    }
  }
}
