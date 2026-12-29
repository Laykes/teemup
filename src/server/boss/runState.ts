import {
  PLAYER_SPAWN_JITTER,
  PLAYER_SPAWN_RADIUS,
} from '../../shared/config.js';
import type { GameWorld } from '../gameWorld.js';
import { resetMicroEventState } from '../microEvents/index.js';
import { resetPlayerForRun } from '../playerLifecycle.js';
import { updateWorldBoss } from './ai.js';
import { selectNextBossDefinition } from './bosses/index.js';
import { computeAvgPlayerLevel } from './scaling.js';
import { spawnWorldBoss } from './spawn.js';
import { resetBossRuntime } from './state.js';

export interface ResetArenaOptions {
  preserveProgression?: boolean;
}

export function resetArenaForNextRun(
  world: GameWorld,
  options?: ResetArenaOptions
): void {
  world.flushPendingGlobalXp?.();
  const preserveProgression =
    options?.preserveProgression ??
    world.bossState.runPhase === 'VICTORY_COLLAPSE';

  world.runGeneration++;
  world.clearArenaEntities();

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
    const avgLevel = computeAvgPlayerLevel(world.players);
    nextAvgLevelTrigger = Math.max(
      world.bossConfig.avgLevelTrigger,
      Math.floor(avgLevel) + 3
    );
  }

  const nextBoss = selectNextBossDefinition(
    world.bossState.bossDefinition.id,
    world.bossState.bossRotation,
    () => world.random()
  );
  resetBossRuntime(world.bossState, world.bossConfig, nextAvgLevelTrigger);
  world.bossState.bossDefinition = nextBoss;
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

      const avgLevel = computeAvgPlayerLevel(world.players);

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
