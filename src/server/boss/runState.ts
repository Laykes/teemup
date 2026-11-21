import {
  PLAYER_SPAWN_JITTER,
  PLAYER_SPAWN_RADIUS,
} from '../../shared/config.js';
import type { GameWorld } from '../gameWorld.js';
import { resetPlayerForRun } from '../playerLifecycle.js';
import { resetMicroEventState } from '../systems/microEventSystem.js';
import { updateWorldBoss } from './ai.js';
import { spawnWorldBoss } from './spawn.js';
import { resetBossRuntime } from './state.js';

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

  world.runGeneration++;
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
    resetPlayerForRun(world, player, pos, { preserveProgression });
  }

  let nextAvgLevelTrigger = world.bossConfig.avgLevelTrigger;
  if (preserveProgression) {
    let avgLevel = 0;
    if (world.players.size > 0) {
      let sum = 0;
      for (const p of world.players.values()) {
        sum += p.level;
      }
      avgLevel = sum / world.players.size;
    }
    nextAvgLevelTrigger = Math.max(
      world.bossConfig.avgLevelTrigger,
      Math.floor(avgLevel) + 3
    );
  }

  resetBossRuntime(world.bossState, world.bossConfig, nextAvgLevelTrigger);
  resetMicroEventState(world);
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
