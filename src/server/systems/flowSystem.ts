import {
  FLOW_CONFIG,
  getFlowBonuses,
  getFlowTier,
  TRINITY_ROLES,
} from '../../shared/config.js';
import type { FlowNetState, Role } from '../../shared/types.js';
import type { ServerEnemy, ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import type { CombatHook, CombatWorld } from './combat.js';
import {
  getTalentFlowTimerMultiplier,
  onPlayerFlowOverdrive,
} from './talentSystem.js';

export function resetPlayerFlow(player: ServerPlayer): void {
  const hadFlow =
    player.flowChain > 0 ||
    player.flowMeter > 0 ||
    player.flowOverdriveActive ||
    player.flowTrinityActive;
  player.flowChain = 0;
  player.flowMeter = 0;
  player.flowTimerUntil = 0;
  player.flowOverdriveUntil = 0;
  player.flowOverdriveDuration = 0;
  player.flowOverdriveActive = false;
  player.flowTrinityActive = false;
  player.flowTrinityRoles = [];
  player.flowLastRoleContributionAt = -Infinity;
  player.flowLastHealGainAt = -Infinity;
  player.flowLastBlockGainAt = -Infinity;
  player.flowLastBossHitAt = -Infinity;
  if (hadFlow) {
    player.statsDirty = true;
  }
}

export function computeNearbyTrinityRoles(
  world: CombatWorld,
  centerPlayer: ServerPlayer,
  now: number
): Role[] {
  const activeRoles = new Set<Role>();
  const radius = FLOW_CONFIG.trinitySynergyRadius;
  const radiusSq = radius * radius;
  const windowSec = FLOW_CONFIG.trinityRoleWindowSec;

  const considerPlayer = (p: ServerPlayer): void => {
    if (p.dead) return;
    const isSelf = p.id === centerPlayer.id;
    const contributedRecently =
      now - p.flowLastRoleContributionAt <= windowSec ||
      p.flowOverdriveActive ||
      p.flowTimerUntil > now;
    if (!contributedRecently && !isSelf) return;
    if (isSelf && !contributedRecently && p.flowChain <= 0) return;

    if (!isSelf) {
      const dx = p.x - centerPlayer.x;
      const dy = p.y - centerPlayer.y;
      if (dx * dx + dy * dy > radiusSq) return;
    }
    activeRoles.add(p.role);
  };

  if (world.playerSpatialHash) {
    const nearby = world.playerSpatialHash.queryRadius(
      centerPlayer.x,
      centerPlayer.y,
      radius
    );
    considerPlayer(centerPlayer);
    for (const ally of nearby) {
      considerPlayer(ally);
    }
  } else if (world.players) {
    considerPlayer(centerPlayer);
    for (const ally of world.players.values()) {
      considerPlayer(ally);
    }
  } else {
    considerPlayer(centerPlayer);
  }

  return TRINITY_ROLES.filter((role) => activeRoles.has(role));
}

function activateOverdriveForPlayer(
  world: CombatWorld,
  player: ServerPlayer,
  now: number,
  duration: number,
  isTrinity: boolean,
  trinityRoles: Role[]
): void {
  player.flowOverdriveActive = true;
  player.flowOverdriveDuration = Math.max(player.flowOverdriveDuration, duration);
  player.flowOverdriveUntil = Math.max(player.flowOverdriveUntil, now + duration);
  player.flowTimerUntil = Math.max(
    player.flowTimerUntil,
    player.flowOverdriveUntil + FLOW_CONFIG.postOverdriveGraceSec
  );
  player.flowMeter = FLOW_CONFIG.maxMeter;
  player.flowTrinityActive = player.flowTrinityActive || isTrinity;
  player.flowTrinityRoles = [...trinityRoles];
  if (player.flowChain < 1) {
    player.flowChain = 1;
  }
  player.statsDirty = true;
  onPlayerFlowOverdrive(world, player, now);
}

export function igniteFlowOverdrive(
  world: CombatWorld,
  triggerPlayer: ServerPlayer,
  now: number
): boolean {
  const trinityRoles = computeNearbyTrinityRoles(world, triggerPlayer, now);
  const isTrinity = trinityRoles.length >= TRINITY_ROLES.length;
  const duration = isTrinity
    ? FLOW_CONFIG.trinityOverdriveDurationSec
    : FLOW_CONFIG.overdriveDurationSec;

  activateOverdriveForPlayer(
    world,
    triggerPlayer,
    now,
    duration,
    isTrinity,
    trinityRoles
  );

  if (isTrinity) {
    const radius = FLOW_CONFIG.trinitySynergyRadius;
    const radiusSq = radius * radius;
    const candidates: Iterable<ServerPlayer> = world.playerSpatialHash
      ? world.playerSpatialHash.queryRadius(
          triggerPlayer.x,
          triggerPlayer.y,
          radius
        )
      : world.players
        ? world.players.values()
        : [];

    for (const ally of candidates) {
      if (ally.dead || ally.id === triggerPlayer.id) continue;
      const dx = ally.x - triggerPlayer.x;
      const dy = ally.y - triggerPlayer.y;
      if (dx * dx + dy * dy > radiusSq) continue;
      activateOverdriveForPlayer(world, ally, now, duration, true, trinityRoles);
    }
  }

  world.events.push({
    type: 'flow_overdrive',
    playerId: triggerPlayer.id,
    x: triggerPlayer.x,
    y: triggerPlayer.y,
    isTrinity,
    trinityRoles,
    chain: triggerPlayer.flowChain,
  });

  return isTrinity;
}

export interface FlowActionParams {
  chainGain: number;
  meterGain: number;
  now: number;
  refreshTimer?: boolean;
}

export function recordFlowAction(
  world: CombatWorld,
  player: ServerPlayer,
  params: FlowActionParams
): void {
  if (player.dead) return;
  const { chainGain, meterGain, now, refreshTimer = true } = params;

  const prevTier = getFlowTier(player.flowChain);
  const prevOverdrive = player.flowOverdriveActive;

  player.flowLastRoleContributionAt = now;

  if (chainGain > 0) {
    player.flowChain += chainGain;
  }

  if (refreshTimer) {
    player.flowTimerUntil = Math.max(
      player.flowTimerUntil,
      now + FLOW_CONFIG.timerDurationSec * getTalentFlowTimerMultiplier(player)
    );
  }

  if (!player.flowOverdriveActive && meterGain > 0) {
    player.flowMeter = Math.min(
      FLOW_CONFIG.maxMeter,
      Math.round((player.flowMeter + meterGain) * 10) / 10
    );
  }

  player.flowTrinityRoles = computeNearbyTrinityRoles(world, player, now);

  if (
    !player.flowOverdriveActive &&
    player.flowMeter >= FLOW_CONFIG.maxMeter
  ) {
    igniteFlowOverdrive(world, player, now);
  }

  const nextTier = getFlowTier(player.flowChain);
  if (nextTier !== prevTier || player.flowOverdriveActive !== prevOverdrive) {
    player.statsDirty = true;
  }
}

export function notifyTankTauntFlow(
  world: CombatWorld,
  tank: ServerPlayer,
  tauntedCount: number,
  now: number
): void {
  if (tank.dead || tauntedCount <= 0) return;
  const meterGain = Math.min(
    FLOW_CONFIG.tauntMaxMeterGain,
    FLOW_CONFIG.tauntBaseMeterGain +
      Math.max(0, tauntedCount - 1) * FLOW_CONFIG.tauntPerEnemyMeterGain
  );
  recordFlowAction(world, tank, {
    chainGain: FLOW_CONFIG.tauntChainGain,
    meterGain,
    now,
  });
}

export function updateFlowSystem(world: GameWorld): void {
  const now = world.time;

  for (const player of world.players.values()) {
    if (player.dead) continue;

    if (player.flowOverdriveActive && now >= player.flowOverdriveUntil) {
      player.flowOverdriveActive = false;
      player.flowOverdriveUntil = 0;
      player.flowOverdriveDuration = 0;
      player.flowTrinityActive = false;
      player.flowMeter = 0;
      player.flowTimerUntil = Math.max(
        player.flowTimerUntil,
        now + FLOW_CONFIG.postOverdriveGraceSec
      );
      player.statsDirty = true;
    }

    if (
      !player.flowOverdriveActive &&
      (player.flowChain > 0 || player.flowMeter > 0) &&
      now >= player.flowTimerUntil
    ) {
      player.flowChain = 0;
      player.flowMeter = 0;
      player.flowTimerUntil = 0;
      player.flowTrinityActive = false;
      player.statsDirty = true;
    }

    if (
      player.flowChain > 0 ||
      player.flowOverdriveActive ||
      now - player.flowLastRoleContributionAt <= FLOW_CONFIG.trinityRoleWindowSec
    ) {
      player.flowTrinityRoles = computeNearbyTrinityRoles(world, player, now);
    } else if (player.flowTrinityRoles.length > 0) {
      player.flowTrinityRoles = [];
    }
  }
}

export function serializePlayerFlow(
  player: ServerPlayer,
  now: number
): FlowNetState {
  const overdriveRemaining = player.flowOverdriveActive
    ? Math.max(0, player.flowOverdriveUntil - now)
    : 0;
  const overdriveActive = overdriveRemaining > 0;
  const bonuses = getFlowBonuses(player.flowChain, overdriveActive);
  const timerRemaining = overdriveActive
    ? FLOW_CONFIG.timerDurationSec
    : Math.max(0, player.flowTimerUntil - now);

  return {
    chain: player.flowChain,
    tier: bonuses.tier,
    meter: Math.round(player.flowMeter * 10) / 10,
    timerRemaining: Math.round(timerRemaining * 100) / 100,
    timerDuration: FLOW_CONFIG.timerDurationSec,
    overdriveRemaining: Math.round(overdriveRemaining * 100) / 100,
    overdriveDuration:
      player.flowOverdriveDuration > 0
        ? player.flowOverdriveDuration
        : FLOW_CONFIG.overdriveDurationSec,
    trinityActive: overdriveActive && player.flowTrinityActive,
    trinityRoles: [...player.flowTrinityRoles],
    audioIntensity: bonuses.audioIntensity,
  };
}

export function createFlowCombatHook(): CombatHook {
  return {
    onKill(ctx) {
      if (!ctx.killer || !ctx.killer.isPlayer || ctx.target.isPlayer) return;
      const killer = ctx.killer as ServerPlayer;
      const enemy = ctx.target as ServerEnemy;

      let chainGain: number = FLOW_CONFIG.killChainGain;
      let meterGain: number = FLOW_CONFIG.killMeterGain;
      if (enemy.tier === 'BOSS') {
        chainGain = FLOW_CONFIG.bossKillChainGain;
        meterGain = FLOW_CONFIG.bossKillMeterGain;
      } else if (enemy.tier === 'LARGE') {
        chainGain = FLOW_CONFIG.eliteKillChainGain;
        meterGain = FLOW_CONFIG.eliteKillMeterGain;
      }

      recordFlowAction(ctx.world, killer, {
        chainGain,
        meterGain,
        now: ctx.world.time,
      });
    },

    onHealApplied(ctx) {
      if (!ctx.source || !ctx.source.isPlayer || !ctx.target.isPlayer) return;
      if (ctx.sourceId === ctx.targetId) return;
      if (ctx.effectiveHeal < FLOW_CONFIG.healMinEffective) return;

      const healer = ctx.source as ServerPlayer;
      const now = ctx.world.time;
      if (now - healer.flowLastHealGainAt < FLOW_CONFIG.healThrottleSec) {
        // Still keep the decay timer refreshed on rapid heals
        if (healer.flowChain > 0) {
          healer.flowTimerUntil = Math.max(
            healer.flowTimerUntil,
            now + FLOW_CONFIG.timerDurationSec
          );
          healer.flowLastRoleContributionAt = now;
        }
        return;
      }

      healer.flowLastHealGainAt = now;
      recordFlowAction(ctx.world, healer, {
        chainGain: FLOW_CONFIG.healChainGain,
        meterGain: FLOW_CONFIG.healMeterGain,
        now,
      });
    },

    onDamageTaken(ctx) {
      if (!ctx.target.isPlayer || ctx.absorbed <= 0) return;
      if (ctx.source && ctx.source.isPlayer) return;

      const defender = ctx.target as ServerPlayer;
      const now = ctx.world.time;
      if (now - defender.flowLastBlockGainAt < FLOW_CONFIG.blockThrottleSec) {
        if (defender.flowChain > 0) {
          defender.flowTimerUntil = Math.max(
            defender.flowTimerUntil,
            now + FLOW_CONFIG.timerDurationSec
          );
          defender.flowLastRoleContributionAt = now;
        }
        return;
      }

      defender.flowLastBlockGainAt = now;
      recordFlowAction(ctx.world, defender, {
        chainGain: FLOW_CONFIG.blockChainGain,
        meterGain: FLOW_CONFIG.blockMeterGain,
        now,
      });
    },

    onDamageDealt(ctx) {
      if (
        ctx.isProc ||
        !ctx.source ||
        !ctx.source.isPlayer ||
        ctx.target.isPlayer
      ) {
        return;
      }
      const enemy = ctx.target as ServerEnemy;
      if (enemy.tier !== 'BOSS') return;

      const attacker = ctx.source as ServerPlayer;
      const now = ctx.world.time;
      if (now - attacker.flowLastBossHitAt < FLOW_CONFIG.bossHitThrottleSec) {
        return;
      }

      attacker.flowLastBossHitAt = now;
      recordFlowAction(ctx.world, attacker, {
        chainGain: attacker.flowChain === 0 ? 1 : 0,
        meterGain: FLOW_CONFIG.bossHitMeterGain,
        now,
      });
    },
  };
}
