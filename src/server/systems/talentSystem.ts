import { ROLE_CONFIGS } from '../../shared/config.js';
import { TALENT_REGISTRY } from '../../shared/talents.js';
import type { ServerEnemy, ServerPlayer } from '../entities.js';
import type { StatBlock } from '../perks/types.js';
import {
  applyDamage,
  applyHeal,
  type CombatHook,
  type CombatWorld,
} from './combat.js';
import { addEffect } from './effectSystem.js';
import { grantBonusPerkDraft } from './perkSystem.js';
import { getPlayerStats } from './statPipeline.js';

const MENDING_TICK_INTERVAL_SEC = 1.0;
const MENDING_RATIO_PER_RANK = 0.012;
const CRIT_CHANCE_PER_RANK = 0.08;
const CRIT_BONUS_DAMAGE_RATIO = 0.5;
const KILL_FRENZY_HASTE_MAG = 0.2;
const KILL_FRENZY_DURATION_SEC = 2.5;
const NOVA_KILLS_REQUIRED = 5;
const NOVA_DAMAGE_RATIO = 0.6;
const NOVA_RADIUS = 135;
const SECOND_WIND_HP_THRESHOLD = 0.35;
const SECOND_WIND_SHIELD_RATIO = 0.3;
const SECOND_WIND_DURATION_SEC = 4.0;
const SECOND_WIND_COOLDOWN_SEC = 25.0;
const SPAWN_SHIELD_RATIO = 0.25;
const SPAWN_SHIELD_DURATION_SEC = 10.0;
const SPAWN_RESPAWN_REDUCTION = 0.2;
const OVERDRIVE_HEAL_RATIO = 0.25;
const OVERDRIVE_SHIELD_RATIO = 0.2;
const OVERDRIVE_SHIELD_DURATION_SEC = 5.0;
const OVERDRIVE_CD2_REDUCTION_RATIO = 0.3;

export function getTalentRank(player: ServerPlayer, talentId: string): number {
  const raw = player.talentRanks?.[talentId] ?? 0;
  const def = TALENT_REGISTRY[talentId];
  if (!def || !Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(def.maxRank, Math.floor(raw));
}

export function applyTalentStatModifiers(
  player: ServerPlayer,
  stats: StatBlock
): void {
  const powerRank = getTalentRank(player, 'combat_power');
  if (powerRank > 0) {
    stats.damageMul *= 1 + 0.04 * powerRank;
  }

  const hasteRank = getTalentRank(player, 'combat_haste');
  if (hasteRank > 0) {
    stats.attackSpeedMul *= 1 + 0.04 * hasteRank;
    stats.cooldownMul *= Math.max(0.5, 1 - 0.03 * hasteRank);
  }

  const vitalityRank = getTalentRank(player, 'fort_vitality');
  if (vitalityRank > 0) {
    stats.maxHpMul *= 1 + 0.06 * vitalityRank;
  }

  const aegisRank = getTalentRank(player, 'fort_aegis');
  if (aegisRank > 0) {
    const mul = 1 + 0.08 * aegisRank;
    stats.healMul *= mul;
    stats.shieldMul *= mul;
  }

  const swiftnessRank = getTalentRank(player, 'util_swiftness');
  if (swiftnessRank > 0) {
    stats.moveSpeedMul *= 1 + 0.04 * swiftnessRank;
    stats.orbMagnetRadiusMul *= 1 + 0.15 * swiftnessRank;
  }
}

export function applyTalentXpModifiers(
  player: ServerPlayer,
  amount: number
): number {
  const scholarRank = getTalentRank(player, 'util_scholar');
  if (scholarRank <= 0) return amount;
  return amount * (1 + 0.08 * scholarRank);
}

export function getTalentFlowTimerMultiplier(player: ServerPlayer): number {
  const flowRank = getTalentRank(player, 'util_flow');
  return flowRank > 0 ? 1 + 0.15 * flowRank : 1;
}

export function getTalentGlobalXpMultiplier(player: ServerPlayer): number {
  const flowRank = getTalentRank(player, 'util_flow');
  return flowRank > 0 ? 1 + 0.1 * flowRank : 1;
}

export function computeGlobalXpGain(
  player: ServerPlayer,
  baseAmount: number
): number {
  if (player.isBot || !player.userId || !Number.isFinite(baseAmount) || baseAmount <= 0) {
    return 0;
  }
  return Math.round(baseAmount * getTalentGlobalXpMultiplier(player));
}

export function awardGlobalXp(
  player: ServerPlayer,
  baseAmount: number
): number {
  const gained = computeGlobalXpGain(player, baseAmount);
  if (gained <= 0) return 0;
  player.sessionGlobalXpEarned = (player.sessionGlobalXpEarned ?? 0) + gained;
  player.sessionGlobalXpPending = (player.sessionGlobalXpPending ?? 0) + gained;
  return gained;
}

export function getTalentRespawnDurationSec(
  player: ServerPlayer,
  baseSec: number
): number {
  if (getTalentRank(player, 'fort_spawn_shield') > 0) {
    return Math.round(baseSec * (1 - SPAWN_RESPAWN_REDUCTION) * 100) / 100;
  }
  return baseSec;
}

export function applyTalentSpawnEffects(
  player: ServerPlayer,
  now: number
): void {
  if (getTalentRank(player, 'fort_spawn_shield') <= 0) return;
  const stats = getPlayerStats(player);
  const shieldAmount = Math.round(
    player.maxHp * SPAWN_SHIELD_RATIO * stats.shieldMul
  );
  if (shieldAmount <= 0) return;
  addEffect(player, {
    type: 'SHIELD',
    sourceId: 'talent:fort_spawn_shield',
    magnitude: shieldAmount,
    stacks: 1,
    expiresAt: now + SPAWN_SHIELD_DURATION_SEC,
    stackRule: 'REFRESH',
  });
}

export function applyTalentRunStartEffects(
  player: ServerPlayer,
  now: number,
  rng: () => number = Math.random
): void {
  if (
    getTalentRank(player, 'util_headstart') > 0 &&
    !player.talentHeadstartGranted
  ) {
    if (grantBonusPerkDraft(player, { epicOnly: false }, rng)) {
      player.talentHeadstartGranted = true;
    }
  }
  applyTalentSpawnEffects(player, now);
}

export function onPlayerFlowOverdrive(
  world: CombatWorld,
  player: ServerPlayer,
  now: number
): void {
  if (getTalentRank(player, 'util_overdrive_shield') <= 0) return;
  const stats = getPlayerStats(player);

  applyHeal(world, {
    sourceId: player.id,
    targetId: player.id,
    amount: Math.round(player.maxHp * OVERDRIVE_HEAL_RATIO),
    isProc: true,
    procDepth: 1,
  });

  const shieldAmount = Math.round(
    player.maxHp * OVERDRIVE_SHIELD_RATIO * stats.shieldMul
  );
  if (shieldAmount > 0) {
    addEffect(player, {
      type: 'SHIELD',
      sourceId: 'talent:util_overdrive_shield',
      magnitude: shieldAmount,
      stacks: 1,
      expiresAt: now + OVERDRIVE_SHIELD_DURATION_SEC,
      stackRule: 'MAX',
    });
  }

  if (player.cd2Until > now) {
    const remaining = player.cd2Until - now;
    player.cd2Until = now + remaining * (1 - OVERDRIVE_CD2_REDUCTION_RATIO);
  }
}

export function resetTalentTransientState(player: ServerPlayer): void {
  if (!player.talentState) {
    player.talentState = {};
    return;
  }
  delete player.talentState.mendingAccum;
  delete player.talentState.novaKillCount;
  delete player.talentState.secondWindReadyAt;
}

export function updatePassiveTalents(world: CombatWorld, dt: number): void {
  if (!world.players || dt <= 0) return;

  for (const player of world.players.values()) {
    if (player.dead || player.hp <= 0) continue;
    const mendingRank = getTalentRank(player, 'fort_mending');
    if (mendingRank <= 0) continue;

    if (!player.talentState) player.talentState = {};
    const prevAccum =
      typeof player.talentState.mendingAccum === 'number'
        ? player.talentState.mendingAccum
        : 0;
    const nextAccum = prevAccum + dt;

    if (nextAccum >= MENDING_TICK_INTERVAL_SEC) {
      player.talentState.mendingAccum = nextAccum - MENDING_TICK_INTERVAL_SEC;
      if (player.hp < player.maxHp) {
        const stats = getPlayerStats(player);
        const healAmount = Math.round(
          player.maxHp * MENDING_RATIO_PER_RANK * mendingRank * stats.healMul
        );
        if (healAmount > 0) {
          applyHeal(world, {
            sourceId: player.id,
            targetId: player.id,
            amount: healAmount,
            isProc: true,
            procDepth: 1,
          });
        }
      }
    } else {
      player.talentState.mendingAccum = nextAccum;
    }
  }
}

export function createTalentCombatHook(
  rngOverride?: () => number
): CombatHook {
  const roll = (world: CombatWorld): number => {
    if (rngOverride) return rngOverride();
    const w = world as { random?: () => number };
    return typeof w.random === 'function' ? w.random() : Math.random();
  };

  return {
    onDamageDealt(ctx) {
      if (ctx.isProc) return;
      if (ctx.kind !== 'ABILITY_1' && ctx.kind !== 'ABILITY_2') return;
      if (!ctx.source?.isPlayer || ctx.target.isPlayer) return;

      const player = ctx.source as ServerPlayer;
      const critRank = getTalentRank(player, 'combat_crit');
      if (critRank <= 0) return;

      const chance = CRIT_CHANCE_PER_RANK * critRank;
      if (roll(ctx.world) >= chance) return;

      const bonusDmg = Math.round(ctx.rawAmount * CRIT_BONUS_DAMAGE_RATIO * 100) / 100;
      if (bonusDmg <= 0) return;

      applyDamage(ctx.world, {
        sourceId: player.id,
        targetId: ctx.target.id,
        amount: bonusDmg,
        kind: 'PROC',
        isProc: true,
        procDepth: ctx.procDepth + 1,
      });

      ctx.world.events.push({
        type: 'perk_fx',
        fxKind: 'EXECUTE_CRIT',
        sourceId: player.id,
        x: ctx.target.x,
        y: ctx.target.y,
      });
    },

    onDamageTaken(ctx) {
      if (!ctx.target.isPlayer || ctx.target.dead || ctx.target.hp <= 0) return;
      const player = ctx.target as ServerPlayer;
      if (getTalentRank(player, 'fort_second_wind') <= 0) return;

      const ratio = player.hp / Math.max(1, player.maxHp);
      if (ratio >= SECOND_WIND_HP_THRESHOLD) return;

      if (!player.talentState) player.talentState = {};
      const readyAt =
        typeof player.talentState.secondWindReadyAt === 'number'
          ? player.talentState.secondWindReadyAt
          : 0;
      if (ctx.world.time < readyAt) return;

      player.talentState.secondWindReadyAt =
        ctx.world.time + SECOND_WIND_COOLDOWN_SEC;

      const stats = getPlayerStats(player);
      const shieldAmount = Math.round(
        player.maxHp * SECOND_WIND_SHIELD_RATIO * stats.shieldMul
      );
      if (shieldAmount <= 0) return;

      addEffect(player, {
        type: 'SHIELD',
        sourceId: 'talent:fort_second_wind',
        magnitude: shieldAmount,
        stacks: 1,
        expiresAt: ctx.world.time + SECOND_WIND_DURATION_SEC,
        stackRule: 'REFRESH',
      });
    },

    onKill(ctx) {
      if (!ctx.killer?.isPlayer || ctx.target.isPlayer) return;
      const player = ctx.killer as ServerPlayer;

      if (getTalentRank(player, 'combat_kill_frenzy') > 0) {
        addEffect(player, {
          type: 'HASTE',
          sourceId: 'talent:combat_kill_frenzy',
          magnitude: KILL_FRENZY_HASTE_MAG,
          stacks: 1,
          expiresAt: ctx.world.time + KILL_FRENZY_DURATION_SEC,
          stackRule: 'REFRESH',
        });
      }

      if (getTalentRank(player, 'combat_nova') > 0) {
        if (!player.talentState) player.talentState = {};
        const prevKills =
          typeof player.talentState.novaKillCount === 'number'
            ? player.talentState.novaKillCount
            : 0;
        const nextKills = prevKills + 1;

        if (nextKills >= NOVA_KILLS_REQUIRED) {
          player.talentState.novaKillCount = 0;
          const stats = getPlayerStats(player);
          const roleBase = ROLE_CONFIGS[player.role].ability1.damage;
          const novaDamage = Math.round(
            roleBase * NOVA_DAMAGE_RATIO * stats.damageMul * 100
          ) / 100;

          const enemies: Iterable<ServerEnemy> = ctx.world.enemySpatialHash
            ? ctx.world.enemySpatialHash.queryRadius(
                ctx.target.x,
                ctx.target.y,
                NOVA_RADIUS
              )
            : ctx.world.enemies
              ? ctx.world.enemies.values()
              : [];

          const radiusSq = NOVA_RADIUS * NOVA_RADIUS;
          for (const enemy of enemies) {
            if (enemy.dead || enemy.id === ctx.target.id) continue;
            const dx = enemy.x - ctx.target.x;
            const dy = enemy.y - ctx.target.y;
            if (dx * dx + dy * dy > radiusSq) continue;
            applyDamage(ctx.world, {
              sourceId: player.id,
              targetId: enemy.id,
              amount: novaDamage,
              kind: 'PROC',
              isProc: true,
              procDepth: 1,
            });
          }

          ctx.world.events.push({
            type: 'perk_fx',
            fxKind: 'AOE_SPLASH',
            sourceId: player.id,
            x: ctx.target.x,
            y: ctx.target.y,
            radius: NOVA_RADIUS,
          });
        } else {
          player.talentState.novaKillCount = nextKills;
        }
      }
    },
  };
}
