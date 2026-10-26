import {
  AOI_RADIUS,
  BOSS_CRATER_RADIUS,
  BOT_CONFIG,
  MIDDLE_RING_RADIUS,
  OUTER_RING_RADIUS,
  PLAYER_SPAWN_RADIUS,
} from '../../shared/config.js';
import { clampToArena } from '../../shared/sim/movement.js';
import type { PlayerInput, Role } from '../../shared/types.js';
import {
  evaluateBotBrain,
  type BotBrainDecision,
} from '../bots/brain.js';
import {
  getComplementaryRoles,
  updateBuddyMatching,
  type BotBuddyLink,
} from '../bots/buddyMatcher.js';
import { pickBotName } from '../bots/names.js';
import {
  buildBotPerception,
  isForeignDeathOrb,
} from '../bots/perception.js';
import { executeDdBehavior } from '../bots/roles/ddBehavior.js';
import { executeHealBehavior } from '../bots/roles/healBehavior.js';
import { executeTankBehavior } from '../bots/roles/tankBehavior.js';
import {
  applyAimSpread,
  arenaBoundarySteering,
  arrive,
  clampVecMagnitude,
  flee,
  hazardAvoidance,
  normalizeVec,
  preventHazardEntry,
  seek,
  separation,
  type Vec2,
} from '../bots/steering.js';
import type { GameWorld, ServerPlayer } from '../gameWorld.js';

export interface BotAgentState {
  botId: string;
  staggerSlot: number;
  decision: BotBrainDecision | null;
  reactionDelaySec: number;
  aimSpreadNoise: number;
  hesitating: boolean;
  roamTarget: Vec2;
  roamUntil: number;
  lastCombatAt: number;
  despawnStartedAt: number | null;
  inputSeq: number;
}

export interface BotSystemState {
  agents: Map<string, BotAgentState>;
  links: Map<string, BotBuddyLink>;
  nextStaggerSlot: number;
  lastStepMs: number;
}

const ALL_ROLES: readonly Role[] = ['TANK', 'DD', 'HEAL'];

export function createBotSystemState(): BotSystemState {
  return {
    agents: new Map(),
    links: new Map(),
    nextStaggerSlot: 0,
    lastStepMs: 0,
  };
}

export function updateBotSystem(world: GameWorld, _dt: number): void {
  const startMs = performance.now();
  const state = world.botSystemState;

  manageArenaBotPopulation(world, state);
  updateBuddyMatching(world.players, state.links);

  const preset =
    BOT_CONFIG.presets[BOT_CONFIG.difficulty] ?? BOT_CONFIG.presets.NORMAL;

  for (const bot of world.players.values()) {
    if (!bot.isBot) continue;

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

    // Apply separation, buddy tether & boundary steering when not actively emergency-dodging
    if (decision.state !== 'DODGE') {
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
      const boundary = arenaBoundarySteering(bot, decision.state === 'ROAM');
      const combined = clampVecMagnitude(
        desiredMove.x + buddyPullX + sep.x * 0.42 + boundary.x * 0.9,
        desiredMove.y + buddyPullY + sep.y * 0.42 + boundary.y * 0.9,
        1
      );
      desiredMove = preventHazardEntry(
        bot,
        combined,
        hazardZones,
        BOT_CONFIG.hazardSafetyMargin
      );
    }

    const spreadAim = applyAimSpread(
      aimDir.x,
      aimDir.y,
      targetDist,
      agent.aimSpreadNoise,
      preset.aimSpreadBaseRad,
      preset.aimSpreadPerDistRad
    );

    if (agent.hesitating && decision.state !== 'DODGE') {
      ability1 = false;
      ability2 = false;
    }

    agent.inputSeq++;
    const input: PlayerInput = {
      seq: agent.inputSeq,
      moveX: desiredMove.x,
      moveY: desiredMove.y,
      aimX: spreadAim.x,
      aimY: spreadAim.y,
      ability1,
      ability2,
    };

    world.queuePlayerInput(bot.id, input);
  }

  const elapsedMs = performance.now() - startMs;
  state.lastStepMs = elapsedMs;
  world.lastBotStepMs = elapsedMs;
}

function executeRoleBehavior(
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

function createBotAgent(
  world: GameWorld,
  state: BotSystemState,
  bot: ServerPlayer
): BotAgentState {
  const preset =
    BOT_CONFIG.presets[BOT_CONFIG.difficulty] ?? BOT_CONFIG.presets.NORMAL;
  const reactionDelaySec =
    preset.reactionDelayMinSec +
    world.random() *
      Math.max(0, preset.reactionDelayMaxSec - preset.reactionDelayMinSec);

  const staggerSlot = state.nextStaggerSlot % BOT_CONFIG.decisionIntervalTicks;
  state.nextStaggerSlot++;

  return {
    botId: bot.id,
    staggerSlot,
    decision: null,
    reactionDelaySec,
    aimSpreadNoise: 0,
    hesitating: false,
    roamTarget: pickNextRoamTarget(world, bot, null),
    roamUntil: world.time + 4 + world.random() * 4,
    lastCombatAt: 0,
    despawnStartedAt: null,
    inputSeq: bot.lastAckSeq,
  };
}

function manageArenaBotPopulation(
  world: GameWorld,
  state: BotSystemState
): void {
  for (const id of state.agents.keys()) {
    if (!world.players.has(id)) {
      state.agents.delete(id);
      state.links.delete(id);
    }
  }

  if (world.minArenaPopulation <= 0) {
    return;
  }

  const humans: ServerPlayer[] = [];
  const bots: ServerPlayer[] = [];
  for (const p of world.players.values()) {
    if (p.isBot) bots.push(p);
    else humans.push(p);
  }

  const desiredBotCount = Math.max(0, world.minArenaPopulation - humans.length);

  // Process bots already marked as despawning
  for (const bot of bots) {
    const link = state.links.get(bot.id);
    const agent = state.agents.get(bot.id);
    if (!link?.despawning) continue;

    // If a human left and we need bots again, cancel despawn
    const activeBotCount = bots.filter(
      (b) => !state.links.get(b.id)?.despawning
    ).length;
    if (activeBotCount < desiredBotCount) {
      link.despawning = false;
      if (agent) agent.despawnStartedAt = null;
      continue;
    }

    const outOfSight = isOutsideHumanAoi(bot, humans);
    const despawnElapsed =
      agent?.despawnStartedAt !== null && agent?.despawnStartedAt !== undefined
        ? world.time - agent.despawnStartedAt
        : 999;

    if (outOfSight || despawnElapsed >= 0.4) {
      world.removePlayer(bot.id);
      state.agents.delete(bot.id);
      state.links.delete(bot.id);
    }
  }

  const currentBots: ServerPlayer[] = [];
  const activeBots: ServerPlayer[] = [];
  for (const p of world.players.values()) {
    if (p.isBot) {
      currentBots.push(p);
      if (!state.links.get(p.id)?.despawning) {
        activeBots.push(p);
      }
    }
  }

  // Spawn bots if below desiredBotCount
  if (currentBots.length < desiredBotCount) {
    const toSpawn = desiredBotCount - currentBots.length;
    for (let i = 0; i < toSpawn; i++) {
      spawnAutoFillBot(world, state, humans);
    }
    return;
  }

  // Despawn excess bots if above desiredBotCount
  if (activeBots.length > desiredBotCount) {
    const excess = activeBots.length - desiredBotCount;
    const candidates = [...activeBots].sort((a, b) => {
      const linkA = state.links.get(a.id);
      const linkB = state.links.get(b.id);
      const boundA = linkA?.buddyId ? 1 : 0;
      const boundB = linkB?.buddyId ? 1 : 0;
      if (boundA !== boundB) return boundA - boundB;

      const agentA = state.agents.get(a.id);
      const agentB = state.agents.get(b.id);
      const inCombatA =
        agentA &&
        agentA.lastCombatAt > 0 &&
        world.time - agentA.lastCombatAt < BOT_CONFIG.despawnCombatCooldownSec
          ? 1
          : 0;
      const inCombatB =
        agentB &&
        agentB.lastCombatAt > 0 &&
        world.time - agentB.lastCombatAt < BOT_CONFIG.despawnCombatCooldownSec
          ? 1
          : 0;
      if (inCombatA !== inCombatB) return inCombatA - inCombatB;

      const outA = isOutsideHumanAoi(a, humans) ? 0 : 1;
      const outB = isOutsideHumanAoi(b, humans) ? 0 : 1;
      return outA - outB;
    });

    for (let i = 0; i < excess && i < candidates.length; i++) {
      const bot = candidates[i];
      const agent = state.agents.get(bot.id);
      const inCombat =
        agent &&
        agent.lastCombatAt > 0 &&
        world.time - agent.lastCombatAt < BOT_CONFIG.despawnCombatCooldownSec;

      if (!inCombat || isOutsideHumanAoi(bot, humans) || desiredBotCount === 0) {
        world.removePlayer(bot.id);
        state.agents.delete(bot.id);
        state.links.delete(bot.id);
      } else {
        let link = state.links.get(bot.id);
        if (!link) {
          link = {
            botId: bot.id,
            buddyId: null,
            squadLeaderId: null,
            despawning: true,
          };
          state.links.set(bot.id, link);
        } else {
          link.despawning = true;
          link.buddyId = null;
          link.squadLeaderId = null;
        }
        if (agent) {
          agent.despawnStartedAt = world.time;
        }
      }
    }
  }
}

function isOutsideHumanAoi(
  bot: ServerPlayer,
  humans: ServerPlayer[]
): boolean {
  const aoiSq = AOI_RADIUS * AOI_RADIUS;
  for (const h of humans) {
    const dx = bot.x - h.x;
    const dy = bot.y - h.y;
    if (dx * dx + dy * dy <= aoiSq) {
      return false;
    }
  }
  return true;
}

function stepDespawningBot(
  world: GameWorld,
  bot: ServerPlayer,
  agent: BotAgentState
): void {
  const distFromCenter = Math.hypot(bot.x, bot.y) || 1;
  const move = normalizeVec(bot.x / distFromCenter, bot.y / distFromCenter);
  agent.inputSeq++;
  world.queuePlayerInput(bot.id, {
    seq: agent.inputSeq,
    moveX: move.x,
    moveY: move.y,
    aimX: move.x || 1,
    aimY: move.y,
    ability1: false,
    ability2: false,
  });
}

function spawnAutoFillBot(
  world: GameWorld,
  state: BotSystemState,
  humans: ServerPlayer[]
): ServerPlayer {
  const usedNames = Array.from(world.players.values(), (p) => p.name);
  const name = pickBotName(usedNames, () => world.random());

  const { role, targetHuman } = pickBalancedBotRole(world, state, humans);
  let spawnPos: Vec2;

  if (targetHuman) {
    const angle = world.random() * Math.PI * 2;
    const dist = 240 + world.random() * 180;
    const rawX = targetHuman.x + Math.cos(angle) * dist;
    const rawY = targetHuman.y + Math.sin(angle) * dist;
    spawnPos = clampToArena(rawX, rawY, 28, OUTER_RING_RADIUS - 120);
  } else {
    const angle = world.random() * Math.PI * 2;
    const minR = MIDDLE_RING_RADIUS * 0.72;
    const maxR = PLAYER_SPAWN_RADIUS + 180;
    const r = Math.sqrt(
      minR * minR + world.random() * (maxR * maxR - minR * minR)
    );
    spawnPos = {
      x: Math.cos(angle) * r,
      y: Math.sin(angle) * r,
    };
  }

  const bot = world.addPlayer({
    name,
    role,
    isBot: true,
    x: spawnPos.x,
    y: spawnPos.y,
  });

  const agent = createBotAgent(world, state, bot);
  state.agents.set(bot.id, agent);
  state.links.set(bot.id, {
    botId: bot.id,
    buddyId: targetHuman ? targetHuman.id : null,
    squadLeaderId: null,
    despawning: false,
    approachingBuddy: false,
  });

  return bot;
}

function pickBalancedBotRole(
  world: GameWorld,
  state: BotSystemState,
  humans: ServerPlayer[]
): { role: Role; targetHuman: ServerPlayer | null } {
  // Check if any human needs a complementary role
  for (const human of humans) {
    if (human.dead) continue;
    const boundBots: ServerPlayer[] = [];
    for (const [botId, link] of state.links.entries()) {
      if (link.buddyId === human.id && !link.despawning) {
        const b = world.players.get(botId);
        if (b && !b.dead) boundBots.push(b);
      }
    }
    if (boundBots.length >= BOT_CONFIG.buddyMaxBotsPerHuman) continue;

    const needed = getComplementaryRoles(human.role);
    for (const desiredRole of needed) {
      if (!boundBots.some((b) => b.role === desiredRole)) {
        return { role: desiredRole, targetHuman: human };
      }
    }
  }

  // Otherwise pick the least represented role in the arena
  const counts: Record<Role, number> = { TANK: 0, DD: 0, HEAL: 0 };
  for (const p of world.players.values()) {
    counts[p.role]++;
  }

  let bestRole: Role = 'DD';
  let minCount = Infinity;
  for (const r of ALL_ROLES) {
    if (counts[r] < minCount) {
      minCount = counts[r];
      bestRole = r;
    }
  }
  return { role: bestRole, targetHuman: null };
}

function pickNextRoamTarget(
  world: GameWorld,
  bot: ServerPlayer,
  anchorAlly: ServerPlayer | null
): Vec2 {
  if (world.bossState?.runPhase === 'BOSS_FIGHT') {
    const angle = world.random() * Math.PI * 2;
    const minR = 120;
    const maxR = BOSS_CRATER_RADIUS * 0.7;
    const r = minR + world.random() * (maxR - minR);
    return {
      x: Math.cos(angle) * r,
      y: Math.sin(angle) * r,
    };
  }

  if (anchorAlly) {
    const angle = world.random() * Math.PI * 2;
    const dist = 100 + world.random() * 140;
    return clampToArena(
      anchorAlly.x + Math.cos(angle) * dist,
      anchorAlly.y + Math.sin(angle) * dist,
      bot.radius,
      OUTER_RING_RADIUS - 140
    );
  }

  const currentAngle = Math.atan2(bot.y, bot.x);
  const deltaAngle = (world.random() - 0.35) * 1.2;
  const nextAngle = currentAngle + deltaAngle;
  const minR = MIDDLE_RING_RADIUS * 0.72;
  const maxR = OUTER_RING_RADIUS - 260;
  const r = minR + world.random() * (maxR - minR);
  return {
    x: Math.cos(nextAngle) * r,
    y: Math.sin(nextAngle) * r,
  };
}
