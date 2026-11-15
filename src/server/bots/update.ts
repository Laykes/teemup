import { BOT_CONFIG } from '../../shared/config.js';
import type { PlayerInput, Role } from '../../shared/types.js';
import {
  evaluateBotBrain,
  type BotBrainDecision,
} from './brain.js';
import {
  updateBuddyMatching,
  type BotBuddyLink,
} from './buddyMatcher.js';
import {
  buildBotPerception,
  isForeignDeathOrb,
} from './perception.js';
import { executeDdBehavior } from './roles/ddBehavior.js';
import { executeHealBehavior } from './roles/healBehavior.js';
import { executeTankBehavior } from './roles/tankBehavior.js';
import {
  applyAimSpread,
  arenaBoundarySteering,
  arrive,
  clampVecMagnitude,
  flee,
  hazardAvoidance,
  preventHazardEntry,
  seek,
  separation,
  type Vec2,
} from './steering.js';
import type { ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { updateBotPerkDraft } from './perkDraft.js';
import {
  type BotAgentState,
  createBotAgent,
  pickNextRoamTarget,
} from './state.js';
import {
  manageArenaBotPopulation,
  stepDespawningBot,
} from './population.js';

export function updateBotSystem(world: GameWorld, _dt: number): void {
  const startMs = performance.now();
  const state = world.botSystemState;

  manageArenaBotPopulation(world, state);
  updateBuddyMatching(world.players, state.links);

  const preset =
    BOT_CONFIG.presets[BOT_CONFIG.difficulty] ?? BOT_CONFIG.presets.NORMAL;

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
      continue;
    }

    const link = state.links.get(bot.id);
    if (link?.despawning) {
      stepDespawningBot(world, bot, agent);
      continue;
    }

    const perception = buildBotPerception(
      world,
      bot,
      agent.reactionDelaySec,
      BOT_CONFIG.hazardSafetyMargin
    );

    if (perception.nearestEnemy && perception.nearestEnemy.dist <= 360) {
      agent.lastCombatAt = world.time;
    }

    const { buddy, squadLeader, anchorAlly } = resolveAnchorAlly(
      world,
      link,
      bot
    );

    const isDecisionTick =
      agent.decision === null ||
      (world.tick + agent.staggerSlot) % BOT_CONFIG.decisionIntervalTicks === 0;
    const urgentHazard =
      perception.nearestHazardInside !== null &&
      agent.decision?.state !== 'DODGE';

    if (isDecisionTick || urgentHazard) {
      agent.decision = evaluateBotBrain(perception, {
        currentState: agent.decision?.state,
        buddy,
        squadLeader,
      });
      agent.aimSpreadNoise = world.random() * 2 - 1;
      agent.hesitating = world.random() < preset.hesitationChance;
    }

    const decision = agent.decision!;
    const action = computeDecisionAction(
      world,
      bot,
      agent,
      perception,
      decision,
      anchorAlly
    );

    const adjustedMove = applySteeringModifiers(
      bot,
      action.desiredMove,
      perception,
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

  const elapsedMs = performance.now() - startMs;
  state.lastStepMs = elapsedMs;
  world.lastBotStepMs = elapsedMs;
}

export function executeRoleBehavior(
  role: Role,
  perception: ReturnType<typeof buildBotPerception>,
  decision: BotBrainDecision,
  anchorAlly: ServerPlayer | null
) {
  if (role === 'TANK') {
    return executeTankBehavior(perception, decision, anchorAlly);
  }
  if (role === 'HEAL') {
    return executeHealBehavior(perception, decision, anchorAlly);
  }
  return executeDdBehavior(perception, decision, anchorAlly);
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
  perception: ReturnType<typeof buildBotPerception>,
  decision: BotBrainDecision,
  anchorAlly: ServerPlayer | null
): {
  desiredMove: Vec2;
  aimDir: Vec2;
  ability1: boolean;
  ability2: boolean;
  targetDist: number;
} {
  const hazardZones = perception.hazards.map((h) => h.zone);

  let desiredMove: Vec2 = { x: 0, y: 0 };
  let aimDir: Vec2 = { x: bot.aimX, y: bot.aimY };
  let ability1 = false;
  let ability2 = false;
  let targetDist = 200;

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
  } else if (decision.state === 'RETREAT') {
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
    desiredMove = arrive(
      bot.x,
      bot.y,
      anchorAlly.x,
      anchorAlly.y,
      BOT_CONFIG.buddyTargetDist * 0.75,
      BOT_CONFIG.buddyTargetDist * 1.35
    );
    const roleAction = executeRoleBehavior(bot.role, perception, decision, anchorAlly);
    aimDir = roleAction.aimDir;
    ability1 = roleAction.ability1;
    ability2 = roleAction.ability2;
    targetDist = roleAction.targetDist;
  } else if (
    decision.state === 'ENGAGE' ||
    decision.state === 'KITE' ||
    decision.state === 'SUPPORT_ALLY'
  ) {
    const roleAction = executeRoleBehavior(bot.role, perception, decision, anchorAlly);
    desiredMove = roleAction.desiredMove;
    aimDir = roleAction.aimDir;
    ability1 = roleAction.ability1;
    ability2 = roleAction.ability2;
    targetDist = roleAction.targetDist;
  } else if (
    decision.state === 'COLLECT_ORBS' &&
    perception.nearestOrb &&
    !isForeignDeathOrb(perception.nearestOrb.orb, bot.id)
  ) {
    const orb = perception.nearestOrb.orb;
    desiredMove = seek(bot.x, bot.y, orb.x, orb.y);
    aimDir = desiredMove;
  } else {
    // ROAM
    const distToRoam = Math.hypot(
      agent.roamTarget.x - bot.x,
      agent.roamTarget.y - bot.y
    );
    if (world.time >= agent.roamUntil || distToRoam < 90) {
      agent.roamTarget = pickNextRoamTarget(world, bot, anchorAlly);
      agent.roamUntil = world.time + 5 + world.random() * 4;
    }
    desiredMove = arrive(
      bot.x,
      bot.y,
      agent.roamTarget.x,
      agent.roamTarget.y,
      35,
      140
    );
    if (desiredMove.x !== 0 || desiredMove.y !== 0) {
      aimDir = desiredMove;
    }
  }

  return { desiredMove, aimDir, ability1, ability2, targetDist };
}

function applySteeringModifiers(
  bot: ServerPlayer,
  desiredMove: Vec2,
  perception: ReturnType<typeof buildBotPerception>,
  anchorAlly: ServerPlayer | null,
  decisionState: BotBrainDecision['state']
): Vec2 {
  // Apply separation, buddy tether & boundary steering when not actively emergency-dodging
  if (decisionState === 'DODGE') {
    return desiredMove;
  }

  const hazardZones = perception.hazards.map((h) => h.zone);
  let buddyPullX = 0;
  let buddyPullY = 0;
  if (anchorAlly) {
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

  const sep = separation(
    bot,
    perception.allies.map((a) => a.player),
    BOT_CONFIG.separationRadius
  );
  const boundary = arenaBoundarySteering(bot, decisionState === 'ROAM');
  const combined = clampVecMagnitude(
    desiredMove.x + buddyPullX + sep.x * 0.42 + boundary.x * 0.9,
    desiredMove.y + buddyPullY + sep.y * 0.42 + boundary.y * 0.9,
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
