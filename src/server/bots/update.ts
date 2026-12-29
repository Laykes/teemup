import { BOT_CONFIG, TICK_DT } from '../../shared/config.js';
import type { PlayerInput, Role } from '../../shared/types.js';
import type { ServerPlayer, ServerZone } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { isPlayerAfk } from '../playerLifecycle.js';
import { canPlayerCollectOrb } from '../systems/xpSystem.js';
import { evaluateBotBrain, type BotBrainDecision } from './brain.js';
import { updateBuddyMatching, type BotBuddyLink } from './buddyMatcher.js';
import { computeRoamMove, updateIdleAim } from './idle/idleRoam.js';
import { computeBuddyFollowMove } from './idle/idleStationary.js';
import {
  buildBotPerception,
  type BotPerception,
  createBotPerceptionTickContext,
  isLeavingAfkBuddy,
  refreshBotImmediatePerception,
} from './perception.js';
import { updateBotPerkDraft } from './perkDraft.js';
import { manageArenaBotPopulation, stepDespawningBot } from './population.js';
import { executeDdBehavior } from './roles/ddBehavior.js';
import { executeHealBehavior } from './roles/healBehavior.js';
import { executeTankBehavior } from './roles/tankBehavior.js';
import { type BotAgentState, createBotAgent } from './state.js';
import {
  applyAimSpread,
  arenaBoundarySteering,
  clampVecMagnitude,
  flee,
  hazardAvoidance,
  preventHazardEntry,
  seek,
  separation,
  type Vec2,
} from './steering.js';

const scratchHazardZones: ServerZone[] = [];
const scratchAllyPlayers: ServerPlayer[] = [];

export function updateBotSystem(world: GameWorld, dt: number): void {
  const startMs = performance.now();
  const state = world.botSystemState;
  const safeDt = dt > 0 ? dt : TICK_DT;

  manageArenaBotPopulation(world, state);
  updateBuddyMatching(world.players, state.links, { now: world.time });

  const preset =
    BOT_CONFIG.presets[BOT_CONFIG.difficulty] ?? BOT_CONFIG.presets.NORMAL;
  const tickCtx = createBotPerceptionTickContext(world);
  const inBossFight = world.bossState?.runPhase === 'BOSS_FIGHT';

  for (const bot of world.players.values()) {
    if (!bot.isBot) continue;

    updateBotPerkDraft(bot, world.time, () => world.random());

    let agent = state.agents.get(bot.id);
    if (!agent) {
      agent = createBotAgent(world, state, bot);
      state.agents.set(bot.id, agent);
    }

    if (bot.dead) {
      agent.decision = null;
      agent.cachedPerception = null;
      continue;
    }

    const link = state.links.get(bot.id);
    if (link?.despawning) {
      stepDespawningBot(world, bot, agent);
      continue;
    }

    const isDecisionTick =
      agent.decision === null ||
      agent.cachedPerception === null ||
      (world.tick + agent.staggerSlot) % BOT_CONFIG.decisionIntervalTicks === 0;

    let perception: BotPerception;
    if (isDecisionTick) {
      perception = buildBotPerception(
        world,
        bot,
        agent.reactionDelaySec,
        BOT_CONFIG.hazardSafetyMargin,
        tickCtx
      );
      agent.cachedPerception = perception;
    } else {
      perception = refreshBotImmediatePerception(
        world,
        bot,
        agent.cachedPerception!,
        agent.reactionDelaySec,
        BOT_CONFIG.hazardSafetyMargin,
        tickCtx
      );
    }

    if (perception.nearestEnemy && perception.nearestEnemy.dist <= 360) {
      agent.lastCombatAt = world.time;
    }

    const { buddy, squadLeader, anchorAlly } = resolveAnchorAlly(
      world,
      link,
      bot
    );

    const buddyIsAfk = buddy ? isPlayerAfk(buddy, world.time) : false;

    const urgentHazard =
      perception.nearestHazardInside !== null &&
      agent.decision?.state !== 'DODGE';
    const urgentLeaveAfk =
      isLeavingAfkBuddy({
        hasActiveHumanAnchor: Boolean(buddy && !buddyIsAfk),
        inBossFight,
        nearestAfkHuman: perception.nearestAfkHuman,
      }) &&
      agent.decision?.state !== 'ROAM' &&
      agent.decision?.state !== 'DODGE' &&
      agent.decision?.state !== 'RETREAT';

    if (isDecisionTick || urgentHazard || urgentLeaveAfk) {
      if (!isDecisionTick) {
        perception = buildBotPerception(
          world,
          bot,
          agent.reactionDelaySec,
          BOT_CONFIG.hazardSafetyMargin,
          tickCtx
        );
        agent.cachedPerception = perception;
      }
      agent.decision = evaluateBotBrain(perception, {
        currentState: agent.decision?.state,
        buddy,
        buddyIsAfk,
        squadLeader,
        inBossFight,
      });
      agent.aimSpreadNoise = world.random() * 2 - 1;
      agent.hesitating = world.random() < preset.hesitationChance;
    }

    scratchHazardZones.length = 0;
    for (let i = 0; i < perception.hazards.length; i++) {
      scratchHazardZones.push(perception.hazards[i].zone);
    }

    const decision = agent.decision!;
    const action = computeDecisionAction(
      world,
      bot,
      agent,
      perception,
      decision,
      anchorAlly,
      link,
      scratchHazardZones,
      tickCtx.afkHumans,
      safeDt
    );

    const adjustedMove = applySteeringModifiers(
      world,
      bot,
      action.desiredMove,
      perception,
      scratchHazardZones,
      anchorAlly,
      decision.state
    );

    dispatchBotInput(
      world,
      bot,
      agent,
      adjustedMove,
      action.aimDir,
      action.targetDist,
      action.ability1,
      action.ability2,
      decision.state,
      preset
    );
  }

  scratchHazardZones.length = 0;
  scratchAllyPlayers.length = 0;

  const elapsedMs = performance.now() - startMs;
  state.lastStepMs = elapsedMs;
  world.lastBotStepMs = elapsedMs;
}

export function executeRoleBehavior(
  role: Role,
  perception: BotPerception,
  decision: BotBrainDecision,
  anchorAlly: ServerPlayer | null,
  orbitClockwise?: boolean
) {
  if (role === 'TANK') {
    return executeTankBehavior(perception, decision, anchorAlly);
  }
  if (role === 'HEAL') {
    return executeHealBehavior(perception, decision, anchorAlly, orbitClockwise);
  }
  return executeDdBehavior(perception, decision, anchorAlly, orbitClockwise);
}

function resolveAnchorAlly(
  world: GameWorld,
  link: BotBuddyLink | undefined,
  bot: ServerPlayer
): {
  buddy: ServerPlayer | null;
  squadLeader: ServerPlayer | null;
  anchorAlly: ServerPlayer | null;
} {
  const buddy =
    link?.buddyId && world.players.has(link.buddyId)
      ? world.players.get(link.buddyId) ?? null
      : null;
  const squadLeader =
    link?.squadLeaderId && world.players.has(link.squadLeaderId)
      ? world.players.get(link.squadLeaderId) ?? null
      : null;
  const anchorAlly =
    buddy && !buddy.dead
      ? buddy
      : squadLeader && squadLeader.id !== bot.id && !squadLeader.dead
        ? squadLeader
        : null;

  return { buddy, squadLeader, anchorAlly };
}

function computeDecisionAction(
  world: GameWorld,
  bot: ServerPlayer,
  agent: BotAgentState,
  perception: BotPerception,
  decision: BotBrainDecision,
  anchorAlly: ServerPlayer | null,
  link: BotBuddyLink | undefined,
  hazardZones: readonly ServerZone[],
  afkHumans: readonly ServerPlayer[],
  dt: number
): {
  desiredMove: Vec2;
  aimDir: Vec2;
  ability1: boolean;
  ability2: boolean;
  targetDist: number;
} {
  let desiredMove: Vec2 = { x: 0, y: 0 };
  let aimDir: Vec2 = { x: bot.aimX, y: bot.aimY };
  let ability1 = false;
  let ability2 = false;
  let targetDist = 200;
  let usedIdleAim = false;

  if (decision.state !== 'FOLLOW_BUDDY') {
    agent.inStationaryIdle = false;
  }

  if (decision.state === 'DODGE') {
    desiredMove = hazardAvoidance(
      bot,
      hazardZones,
      BOT_CONFIG.hazardSafetyMargin
    );
    if (desiredMove.x !== 0 || desiredMove.y !== 0) {
      aimDir = desiredMove;
    }
    if (bot.role === 'DD') {
      ability2 = true;
    }
    return { desiredMove, aimDir, ability1, ability2, targetDist };
  }

  if (perception.bossObjectiveZone) {
    const obj = perception.bossObjectiveZone;
    const distToObj = Math.hypot(obj.x - bot.x, obj.y - bot.y);
    if (distToObj > obj.radius * 0.6) {
      desiredMove = seek(bot.x, bot.y, obj.x, obj.y);
      if (perception.nearestEnemy) {
        targetDist = perception.nearestEnemy.dist;
        aimDir = seek(
          bot.x,
          bot.y,
          perception.nearestEnemy.enemy.x,
          perception.nearestEnemy.enemy.y
        );
        ability1 = targetDist <= 420;
      }
      return { desiredMove, aimDir, ability1, ability2, targetDist };
    }
  }

  if (decision.state === 'RETREAT') {
    const healerAlly = perception.allies.find(
      (a) => a.player.role === 'HEAL' && !a.player.dead
    );
    if (healerAlly && healerAlly.dist > 90) {
      desiredMove = seek(
        bot.x,
        bot.y,
        healerAlly.player.x,
        healerAlly.player.y
      );
    } else if (perception.nearestEnemy) {
      desiredMove = flee(
        bot.x,
        bot.y,
        perception.nearestEnemy.enemy.x,
        perception.nearestEnemy.enemy.y
      );
    } else {
      const distCenter = Math.hypot(bot.x, bot.y) || 1;
      desiredMove = { x: bot.x / distCenter, y: bot.y / distCenter };
    }

    if (bot.role === 'HEAL' || bot.role === 'TANK') {
      ability2 = true;
    }
    if (perception.nearestEnemy) {
      targetDist = perception.nearestEnemy.dist;
      aimDir = seek(
        bot.x,
        bot.y,
        perception.nearestEnemy.enemy.x,
        perception.nearestEnemy.enemy.y
      );
      ability1 = targetDist <= 380;
    }
  } else if (decision.state === 'FOLLOW_BUDDY' && anchorAlly) {
    desiredMove = computeBuddyFollowMove(
      world,
      bot,
      agent,
      perception,
      anchorAlly,
      link,
      dt
    );
    const roleAction = executeRoleBehavior(
      bot.role,
      perception,
      decision,
      anchorAlly,
      agent.personality.orbitDirection === 1
    );
    const hasNearbyThreatOrHeal =
      roleAction.ability1 ||
      roleAction.ability2 ||
      decision.targetAlly !== null ||
      (perception.nearestEnemy !== null &&
        perception.nearestEnemy.dist <= BOT_CONFIG.engageRadius);
    if (hasNearbyThreatOrHeal) {
      aimDir = roleAction.aimDir;
      ability1 = roleAction.ability1;
      ability2 = roleAction.ability2;
      targetDist = roleAction.targetDist;
    } else {
      aimDir = updateIdleAim(
        world,
        bot,
        agent,
        perception,
        anchorAlly,
        desiredMove,
        dt
      );
      targetDist = 0;
      usedIdleAim = true;
    }
  } else if (
    decision.state === 'ENGAGE' ||
    decision.state === 'KITE' ||
    decision.state === 'SUPPORT_ALLY'
  ) {
    const roleAction = executeRoleBehavior(
      bot.role,
      perception,
      decision,
      anchorAlly,
      agent.personality.orbitDirection === 1
    );
    desiredMove = roleAction.desiredMove;
    aimDir = roleAction.aimDir;
    ability1 = roleAction.ability1;
    ability2 = roleAction.ability2;
    targetDist = roleAction.targetDist;
  } else if (
    decision.state === 'COLLECT_ORBS' &&
    perception.nearestOrb &&
    canPlayerCollectOrb(bot, perception.nearestOrb.orb, world.time)
  ) {
    const orb = perception.nearestOrb.orb;
    desiredMove = seek(bot.x, bot.y, orb.x, orb.y);
    aimDir = desiredMove;
  } else {
    // ROAM (gravitate toward nearby active Micro-Event if not abandoning an AFK human)
    const activeEvent = world.microEventState?.active;
    const leavingAfk = isLeavingAfkBuddy({
      hasActiveHumanAnchor: Boolean(
        anchorAlly && !anchorAlly.isBot && !isPlayerAfk(anchorAlly, world.time)
      ),
      inBossFight: world.bossState?.runPhase === 'BOSS_FIGHT',
      nearestAfkHuman: perception.nearestAfkHuman,
    });

    const eventDist = activeEvent
      ? Math.hypot(activeEvent.x - bot.x, activeEvent.y - bot.y)
      : Infinity;
    const shouldRushEvent =
      Boolean(activeEvent) &&
      !leavingAfk &&
      eventDist <= 1450 &&
      (!anchorAlly ||
        anchorAlly.isBot ||
        Math.hypot(activeEvent!.x - anchorAlly.x, activeEvent!.y - anchorAlly.y) <=
          900);

    if (shouldRushEvent && activeEvent) {
      if (
        activeEvent.kind === 'OVERCHARGE_SHRINE' &&
        eventDist <= activeEvent.radius * 0.65
      ) {
        desiredMove = { x: 0, y: 0 };
      } else {
        desiredMove = seek(bot.x, bot.y, activeEvent.x, activeEvent.y);
      }
      aimDir =
        desiredMove.x !== 0 || desiredMove.y !== 0
          ? desiredMove
          : updateIdleAim(
              world,
              bot,
              agent,
              perception,
              anchorAlly,
              desiredMove,
              dt
            );
      targetDist = eventDist;
    } else {
      desiredMove = computeRoamMove(
        world,
        bot,
        agent,
        perception,
        anchorAlly,
        afkHumans
      );
      aimDir = updateIdleAim(
        world,
        bot,
        agent,
        perception,
        anchorAlly,
        desiredMove,
        dt
      );
      targetDist = 0;
      usedIdleAim = true;
    }
  }

  if (!usedIdleAim && (aimDir.x !== 0 || aimDir.y !== 0)) {
    agent.idleAimAngle = Math.atan2(aimDir.y, aimDir.x);
    agent.idleAimTargetAngle = agent.idleAimAngle;
  }

  return { desiredMove, aimDir, ability1, ability2, targetDist };
}

function applySteeringModifiers(
  world: GameWorld,
  bot: ServerPlayer,
  desiredMove: Vec2,
  perception: BotPerception,
  hazardZones: readonly ServerZone[],
  anchorAlly: ServerPlayer | null,
  decisionState: BotBrainDecision['state']
): Vec2 {
  // Apply separation, buddy tether & boundary steering when not actively emergency-dodging
  if (decisionState === 'DODGE') {
    return desiredMove;
  }

  let buddyPullX = 0;
  let buddyPullY = 0;
  if (anchorAlly && decisionState !== 'ROAM') {
    const distToAnchor = Math.hypot(
      anchorAlly.x - bot.x,
      anchorAlly.y - bot.y
    );
    if (distToAnchor > 300) {
      const pullStrength = Math.min(1.5, (distToAnchor - 300) / 120);
      buddyPullX = ((anchorAlly.x - bot.x) / distToAnchor) * pullStrength;
      buddyPullY = ((anchorAlly.y - bot.y) / distToAnchor) * pullStrength;
    }
  }

  scratchAllyPlayers.length = 0;
  for (let i = 0; i < perception.allies.length; i++) {
    scratchAllyPlayers.push(perception.allies[i].player);
  }
  const sep = separation(bot, scratchAllyPlayers, BOT_CONFIG.separationRadius);

  // When defending an Overcharge Shrine, gently keep bots inside the shrinking neon ring
  let shrinePullX = 0;
  let shrinePullY = 0;
  const activeEvent = world.microEventState?.active;
  if (
    activeEvent &&
    activeEvent.kind === 'OVERCHARGE_SHRINE' &&
    decisionState !== 'RETREAT'
  ) {
    const distToShrine = Math.hypot(
      activeEvent.x - bot.x,
      activeEvent.y - bot.y
    );
    const keepInsideR = Math.max(40, activeEvent.radius - bot.radius - 18);
    if (distToShrine > keepInsideR && distToShrine < activeEvent.maxRadius + 320) {
      const pull = Math.min(1.25, (distToShrine - keepInsideR) / 95);
      shrinePullX = ((activeEvent.x - bot.x) / distToShrine) * pull;
      shrinePullY = ((activeEvent.y - bot.y) / distToShrine) * pull;
    }
  }

  const avoidInnerCrater =
    decisionState === 'ROAM' && world.bossState?.runPhase !== 'BOSS_FIGHT';
  const boundary = arenaBoundarySteering(bot, avoidInnerCrater);
  const combined = clampVecMagnitude(
    desiredMove.x + buddyPullX + shrinePullX + sep.x * 0.42 + boundary.x * 0.9,
    desiredMove.y + buddyPullY + shrinePullY + sep.y * 0.42 + boundary.y * 0.9,
    1
  );
  return preventHazardEntry(
    bot,
    combined,
    hazardZones,
    BOT_CONFIG.hazardSafetyMargin
  );
}

function dispatchBotInput(
  world: GameWorld,
  bot: ServerPlayer,
  agent: BotAgentState,
  desiredMove: Vec2,
  aimDir: Vec2,
  targetDist: number,
  ability1: boolean,
  ability2: boolean,
  decisionState: BotBrainDecision['state'],
  preset: (typeof BOT_CONFIG.presets)[keyof typeof BOT_CONFIG.presets]
): void {
  const spreadAim = applyAimSpread(
    aimDir.x,
    aimDir.y,
    targetDist,
    agent.aimSpreadNoise,
    preset.aimSpreadBaseRad,
    preset.aimSpreadPerDistRad
  );

  let finalAbility1 = ability1;
  let finalAbility2 = ability2;
  if (agent.hesitating && decisionState !== 'DODGE') {
    finalAbility1 = false;
    finalAbility2 = false;
  }

  agent.inputSeq++;
  const input: PlayerInput = {
    seq: agent.inputSeq,
    moveX: desiredMove.x,
    moveY: desiredMove.y,
    aimX: spreadAim.x,
    aimY: spreadAim.y,
    ability1: finalAbility1,
    ability2: finalAbility2,
  };

  world.queuePlayerInput(bot.id, input);
}
