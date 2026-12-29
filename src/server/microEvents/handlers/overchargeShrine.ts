import { MAP_RADIUS, MICRO_EVENT_META } from '../../../shared/config.js';
import { GLOBAL_XP_CONFIG } from '../../../shared/talents.js';
import { clampToArena } from '../../../shared/sim/movement.js';
import type { MicroEventNetState } from '../../../shared/types.js';
import type { GameWorld } from '../../gameWorld.js';
import { isPlayerAfk } from '../../playerLifecycle.js';
import { applyDamage, applyHeal } from '../../systems/combat.js';
import { addEffect } from '../../systems/effectSystem.js';
import { recordFlowAction } from '../../systems/flowSystem.js';
import { grantBonusPerkDraft } from '../../systems/perkSystem.js';
import { awardGlobalXp } from '../../systems/talentSystem.js';
import {
  cleanupEventEnemies,
  collectEligibleRewardPlayers,
  resolveMicroEvent,
} from '../shared.js';
import type { MicroEventHandler, OverchargeShrineRuntime } from '../types.js';

function spawnShrineEliteWave(
  world: GameWorld,
  active: OverchargeShrineRuntime,
  waveIndex: number
): void {
  const archetypes = waveIndex >= 2 ? ['GOLIATH'] : ['BRUISER', 'SPITTER'];
  const baseAngle = world.random() * Math.PI * 2;
  const spawnDist = active.radius + 95;

  archetypes.forEach((archId, idx) => {
    const a = baseAngle + idx * Math.PI + (world.random() - 0.5) * 0.4;
    const pos = clampToArena(
      active.x + Math.cos(a) * spawnDist,
      active.y + Math.sin(a) * spawnDist,
      44,
      MAP_RADIUS - 50
    );
    const elite = world.spawnEnemy(archId, pos);
    elite.aggroRadius = 1150;
    active.spawnedEnemyIds.add(elite.id);
  });
}

function completeOverchargeShrine(
  world: GameWorld,
  active: OverchargeShrineRuntime
): void {
  const now = world.time;
  const cfg = world.microEventState.config.overchargeShrine;

  const recipients = collectEligibleRewardPlayers(
    world,
    active,
    cfg.rewardRadius
  );

  for (const player of recipients) {
    // 1. Massive Team Overcharge Buff
    addEffect(player, {
      type: 'OVERCHARGE',
      sourceId: active.id,
      magnitude: cfg.teamBuffOverchargeBonus,
      stacks: 1,
      expiresAt: now + cfg.teamBuffDurationSec,
      stackRule: 'MAX',
    });
    addEffect(player, {
      type: 'HASTE',
      sourceId: active.id,
      magnitude: cfg.teamBuffHasteBonus,
      stacks: 1,
      expiresAt: now + cfg.teamBuffDurationSec,
      stackRule: 'MAX',
    });
    addEffect(player, {
      type: 'CDR',
      sourceId: active.id,
      magnitude: cfg.teamBuffCdrBonus,
      stacks: 1,
      expiresAt: now + cfg.teamBuffDurationSec,
      stackRule: 'MAX',
    });
    addEffect(player, {
      type: 'SHIELD',
      sourceId: active.id,
      magnitude: cfg.teamBuffShieldAmount,
      stacks: 1,
      expiresAt: now + cfg.teamBuffDurationSec,
      stackRule: 'STACK',
    });
    applyHeal(world, {
      sourceId: player.id,
      targetId: player.id,
      amount: Math.round(player.maxHp * cfg.teamBuffHealRatio),
      isProc: true,
      procDepth: 1,
    });
    recordFlowAction(world, player, {
      chainGain: 2,
      meterGain: cfg.teamBuffFlowMeterGain,
      now,
    });

    // 2. Guaranteed Role-Signature EPIC Perk Draft
    grantBonusPerkDraft(player, { epicOnly: true }, () => world.random());
    awardGlobalXp(player, GLOBAL_XP_CONFIG.microEventBonus);
  }

  // 3. Shrine Overcharge Discharge: stuns & blasts nearby enemies around the shrine
  const dischargeSourceId = recipients[0]?.id ?? active.id;
  const nearbyEnemies = world.enemySpatialHash.queryRadius(
    active.x,
    active.y,
    cfg.dischargeRadius
  );
  for (const enemy of nearbyEnemies) {
    if (enemy.dead) continue;
    addEffect(enemy, {
      type: 'STUN',
      sourceId: dischargeSourceId,
      magnitude: 1,
      stacks: 1,
      expiresAt: now + cfg.dischargeStunSec,
      stackRule: 'REFRESH',
    });
    applyDamage(world, {
      sourceId: dischargeSourceId,
      targetId: enemy.id,
      amount: cfg.dischargeDamage,
      kind: 'ZONE',
      isProc: true,
      procDepth: 1,
    });
  }

  active.spawnedEnemyIds.clear();
  resolveMicroEvent(
    world,
    active,
    'COMPLETED',
    'TEAM OVERCHARGE + EPIC PERK!'
  );
}

export const overchargeShrineHandler: MicroEventHandler<OverchargeShrineRuntime> =
  {
    kind: 'OVERCHARGE_SHRINE',

    onStart(world, id, pos): OverchargeShrineRuntime {
      const cfg = world.microEventState.config.overchargeShrine;
      const now = world.time;

      const active: OverchargeShrineRuntime = {
        id,
        kind: 'OVERCHARGE_SHRINE',
        x: Math.round(pos.x),
        y: Math.round(pos.y),
        radius: cfg.startRadius,
        maxRadius: cfg.startRadius,
        minRadius: cfg.minRadius,
        startedAt: now,
        expiresAt: now + cfg.maxEventDurationSec,
        duration: cfg.maxEventDurationSec,
        holdElapsed: 0,
        emptyElapsed: 0,
        playersInside: 0,
        triggeredEliteThresholds: new Set<number>([0]),
        spawnedEnemyIds: new Set<string>(),
        participantIds: new Set<string>(),
      };

      spawnShrineEliteWave(world, active, 0);
      return active;
    },

    onTick(world, active, dt): void {
      const now = world.time;
      const cfg = world.microEventState.config.overchargeShrine;

      if (now >= active.expiresAt) {
        cleanupEventEnemies(world, active);
        resolveMicroEvent(world, active, 'FAILED', 'SHRINE OVERCHARGE FAILED');
        return;
      }

      const nearby = world.playerSpatialHash.queryRadius(
        active.x,
        active.y,
        active.radius
      );
      let insideCount = 0;
      for (const player of nearby) {
        if (player.dead) continue;
        if (!player.isBot && isPlayerAfk(player, now)) continue;
        const dx = player.x - active.x;
        const dy = player.y - active.y;
        if (dx * dx + dy * dy <= active.radius * active.radius) {
          insideCount++;
          active.participantIds.add(player.id);
        }
      }
      active.playersInside = insideCount;

      if (insideCount > 0) {
        active.emptyElapsed = 0;
        active.holdElapsed = Math.min(
          cfg.holdDurationSec,
          active.holdElapsed + dt
        );
        // Overtime protection: if defenders are actively holding, don't expire mid-hold
        const holdRemaining = Math.max(
          0,
          cfg.holdDurationSec - active.holdElapsed
        );
        const maxOvertimeCap =
          active.startedAt + cfg.maxEventDurationSec + cfg.holdDurationSec;
        if (active.expiresAt < now + holdRemaining + 1.5) {
          active.expiresAt = Math.min(
            maxOvertimeCap,
            now + holdRemaining + 1.5
          );
        }
      } else if (active.holdElapsed > 0) {
        active.emptyElapsed += dt;
        if (active.emptyElapsed > cfg.emptyGraceSec) {
          active.holdElapsed = Math.max(
            0,
            active.holdElapsed - cfg.emptyDecayRate * dt
          );
        }
      }

      const progress = Math.max(
        0,
        Math.min(1, active.holdElapsed / Math.max(0.01, cfg.holdDurationSec))
      );
      active.radius =
        Math.round(
          (cfg.startRadius - (cfg.startRadius - cfg.minRadius) * progress) * 10
        ) / 10;

      // Spawn Elite guardian waves at configured hold thresholds
      cfg.eliteSpawnThresholds.forEach((threshold, waveIdx) => {
        if (
          progress >= threshold &&
          !active.triggeredEliteThresholds.has(waveIdx)
        ) {
          active.triggeredEliteThresholds.add(waveIdx);
          spawnShrineEliteWave(world, active, waveIdx);
        }
      });

      if (active.holdElapsed >= cfg.holdDurationSec) {
        completeOverchargeShrine(world, active);
      }
    },

    onDamageDealt(_world, active, ctx): void {
      if (!ctx.source) return;
      const dx = ctx.source.x - active.x;
      const dy = ctx.source.y - active.y;
      const engageDist = active.maxRadius + 300;
      if (dx * dx + dy * dy <= engageDist * engageDist) {
        active.participantIds.add(ctx.sourceId);
      }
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
      const holdDur = world.microEventState.config.overchargeShrine.holdDurationSec;
      const progress = Math.max(
        0,
        Math.min(1, active.holdElapsed / Math.max(0.01, holdDur))
      );
      const holdRemaining = Math.max(
        0,
        Math.round((holdDur - active.holdElapsed) * 10) / 10
      );

      return {
        id: active.id,
        kind: active.kind,
        phase: 'ACTIVE',
        title: meta.title,
        subtitle: meta.subtitle,
        x: active.x,
        y: active.y,
        radius: active.radius,
        maxRadius: active.maxRadius,
        minRadius: active.minRadius,
        remaining,
        duration: active.duration,
        progress: Math.round(progress * 1000) / 1000,
        playersInside: active.playersInside,
        holdRemaining,
      };
    },
  };
