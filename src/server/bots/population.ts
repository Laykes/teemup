import {
  AOI_RADIUS,
  BOT_CONFIG,
  MIDDLE_RING_RADIUS,
  OUTER_RING_RADIUS,
  PLAYER_SPAWN_RADIUS,
} from '../../shared/config.js';
import { clampToArena } from '../../shared/sim/movement.js';
import type { Role } from '../../shared/types.js';
import { getComplementaryRoles } from './buddyMatcher.js';
import { pickBotName } from './names.js';
import { normalizeVec, type Vec2 } from './steering.js';
import type { ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { isPlayerAfk } from '../playerLifecycle.js';
import { pickNextRoamTarget } from './roaming.js';
import {
  ALL_ROLES,
  type BotAgentState,
  type BotSystemState,
  createBotAgent,
} from './state.js';

export { pickNextRoamTarget };

export function manageArenaBotPopulation(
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

export function isOutsideHumanAoi(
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

export function stepDespawningBot(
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

export function spawnAutoFillBot(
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

export function pickBalancedBotRole(
  world: GameWorld,
  state: BotSystemState,
  humans: ServerPlayer[]
): { role: Role; targetHuman: ServerPlayer | null } {
  // Check if any human needs a complementary role
  for (const human of humans) {
    if (human.dead || isPlayerAfk(human, world.time)) continue;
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
