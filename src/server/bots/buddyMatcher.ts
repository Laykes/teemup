import { BOT_CONFIG } from '../../shared/config.js';
import type { Role } from '../../shared/types.js';
import type { ServerPlayer } from '../entities.js';

export interface BotBuddyLink {
  botId: string;
  buddyId: string | null;
  squadLeaderId: string | null;
  despawning: boolean;
  approachingBuddy?: boolean;
}

const COMPLEMENTARY_ROLES: Record<Role, readonly [Role, Role]> = {
  HEAL: ['TANK', 'DD'],
  TANK: ['HEAL', 'DD'],
  DD: ['TANK', 'HEAL'],
};

export function isPlayerAfk(
  player: Pick<ServerPlayer, 'isBot' | 'lastActiveAt'>,
  now: number,
  afkTimeoutSec: number = BOT_CONFIG.afkTimeoutSec
): boolean {
  if (player.isBot || afkTimeoutSec <= 0) return false;
  if (typeof player.lastActiveAt !== 'number') return false;
  return now - player.lastActiveAt >= afkTimeoutSec;
}

export function getComplementaryRoles(role: Role): readonly [Role, Role] {
  return COMPLEMENTARY_ROLES[role];
}

export function updateBuddyMatching(
  players: Map<string, ServerPlayer>,
  botLinks: Map<string, BotBuddyLink>,
  options: {
    maxBotsPerHuman?: number;
    unbindDistance?: number;
    assignRadius?: number;
    now?: number;
    afkTimeoutSec?: number;
  } = {}
): void {
  const maxBotsPerHuman =
    options.maxBotsPerHuman ?? BOT_CONFIG.buddyMaxBotsPerHuman;
  const unbindDistance = options.unbindDistance ?? BOT_CONFIG.buddyUnbindDist;
  const assignRadius = options.assignRadius ?? unbindDistance;
  const now = options.now;
  const afkTimeoutSec = options.afkTimeoutSec ?? BOT_CONFIG.afkTimeoutSec;

  const humans: ServerPlayer[] = [];
  const activeBots: ServerPlayer[] = [];

  for (const player of players.values()) {
    if (player.isBot) {
      let link = botLinks.get(player.id);
      if (!link) {
        link = {
          botId: player.id,
          buddyId: null,
          squadLeaderId: null,
          despawning: false,
          approachingBuddy: false,
        };
        botLinks.set(player.id, link);
      }
      if (!link.despawning && !player.dead) {
        activeBots.push(player);
      } else if (link.despawning) {
        link.buddyId = null;
        link.squadLeaderId = null;
        link.approachingBuddy = false;
      }
    } else if (!player.dead) {
      humans.push(player);
    }
  }

  for (const botId of botLinks.keys()) {
    const p = players.get(botId);
    if (!p || !p.isBot) {
      botLinks.delete(botId);
    }
  }

  // 1. Validate existing human bindings; unbind if human left, died, or moved too far
  const humanBoundBots = new Map<string, ServerPlayer[]>();
  for (const human of humans) {
    humanBoundBots.set(human.id, []);
  }

  const justUnboundFromHuman = new Map<string, string>();

  for (const [botId, link] of botLinks.entries()) {
    if (!link.buddyId) continue;
    const bot = players.get(botId);
    const human = players.get(link.buddyId);

    if (
      !bot ||
      bot.dead ||
      link.despawning ||
      !human ||
      human.isBot ||
      human.dead ||
      (now !== undefined && isPlayerAfk(human, now, afkTimeoutSec))
    ) {
      link.buddyId = null;
      link.approachingBuddy = false;
      continue;
    }

    const dist = Math.hypot(bot.x - human.x, bot.y - human.y);
    if (dist <= unbindDistance * 0.75) {
      link.approachingBuddy = false;
    }

    if (dist > unbindDistance && !link.approachingBuddy) {
      justUnboundFromHuman.set(botId, human.id);
      link.buddyId = null;
      link.approachingBuddy = false;
      continue;
    }

    const list = humanBoundBots.get(human.id);
    if (!list || list.length >= maxBotsPerHuman) {
      link.buddyId = null;
      link.approachingBuddy = false;
      continue;
    }
    list.push(bot);
  }

  // 2. Assign unbound bots to humans needing complementary roles
  for (const human of humans) {
    if (now !== undefined && isPlayerAfk(human, now, afkTimeoutSec)) {
      continue;
    }
    const bound = humanBoundBots.get(human.id) ?? [];
    if (bound.length >= maxBotsPerHuman) continue;

    const preferredRoles = getComplementaryRoles(human.role);

    for (const desiredRole of preferredRoles) {
      if (bound.length >= maxBotsPerHuman) break;
      if (bound.some((b) => b.role === desiredRole)) continue;

      let candidate = findClosestUnboundBot(
        human,
        activeBots,
        botLinks,
        justUnboundFromHuman,
        desiredRole,
        assignRadius
      );

      // If no bot of desiredRole is within assignRadius (e.g. spawned across the ring),
      // allow global arena search unless options.assignRadius was explicitly restricted
      if (!candidate && options.assignRadius === undefined) {
        candidate = findClosestUnboundBot(
          human,
          activeBots,
          botLinks,
          justUnboundFromHuman,
          desiredRole,
          Infinity
        );
      }

      if (candidate) {
        const link = botLinks.get(candidate.id)!;
        const dist = Math.hypot(candidate.x - human.x, candidate.y - human.y);
        link.buddyId = human.id;
        link.squadLeaderId = null;
        link.approachingBuddy = dist > unbindDistance * 0.75;
        bound.push(candidate);
      }
    }

    if (bound.length < maxBotsPerHuman) {
      const fallback = findClosestUnboundBot(
        human,
        activeBots,
        botLinks,
        justUnboundFromHuman,
        null,
        assignRadius
      );
      if (fallback) {
        const link = botLinks.get(fallback.id)!;
        const dist = Math.hypot(fallback.x - human.x, fallback.y - human.y);
        link.buddyId = human.id;
        link.squadLeaderId = null;
        link.approachingBuddy = dist > unbindDistance * 0.75;
        bound.push(fallback);
      }
    }
  }

  // 3. Organize remaining unbound bots into 2-3 bot squads
  const unboundBots = activeBots.filter((b) => {
    const link = botLinks.get(b.id);
    return link && !link.buddyId && !link.despawning;
  });

  assignBotSquads(unboundBots, players, botLinks, unbindDistance);
}

function findClosestUnboundBot(
  human: ServerPlayer,
  bots: ServerPlayer[],
  botLinks: Map<string, BotBuddyLink>,
  justUnboundFromHuman: Map<string, string>,
  roleFilter: Role | null,
  maxDist: number
): ServerPlayer | null {
  let best: ServerPlayer | null = null;
  let bestDist = Infinity;

  for (const bot of bots) {
    if (roleFilter && bot.role !== roleFilter) continue;
    if (justUnboundFromHuman.get(bot.id) === human.id) continue;
    const link = botLinks.get(bot.id);
    if (!link || link.buddyId || link.despawning) continue;

    const dist = Math.hypot(bot.x - human.x, bot.y - human.y);
    if (dist <= maxDist && dist < bestDist) {
      bestDist = dist;
      best = bot;
    }
  }

  return best;
}

function assignBotSquads(
  unboundBots: ServerPlayer[],
  players: Map<string, ServerPlayer>,
  botLinks: Map<string, BotBuddyLink>,
  maxSquadSpread: number
): void {
  const validBotIds = new Set(unboundBots.map((b) => b.id));
  const squadMembers = new Map<string, string[]>();

  for (const bot of unboundBots) {
    const link = botLinks.get(bot.id)!;
    if (!link.squadLeaderId || !validBotIds.has(link.squadLeaderId)) {
      link.squadLeaderId = null;
      continue;
    }
    const leader = players.get(link.squadLeaderId);
    if (!leader) {
      link.squadLeaderId = null;
      continue;
    }
    const dist = Math.hypot(bot.x - leader.x, bot.y - leader.y);
    if (dist > maxSquadSpread) {
      link.squadLeaderId = null;
      continue;
    }
    const list = squadMembers.get(link.squadLeaderId) ?? [];
    if (list.length >= BOT_CONFIG.squadSizeMax) {
      link.squadLeaderId = null;
      continue;
    }
    list.push(bot.id);
    squadMembers.set(link.squadLeaderId, list);
  }

  const ungrouped = unboundBots
    .filter((b) => !botLinks.get(b.id)?.squadLeaderId)
    .sort((a, b) => {
      const rank = (r: Role) => (r === 'TANK' ? 0 : r === 'HEAL' ? 1 : 2);
      return rank(a.role) - rank(b.role);
    });

  for (const bot of ungrouped) {
    const link = botLinks.get(bot.id)!;
    if (link.squadLeaderId) continue;

    let joinedLeaderId: string | null = null;
    let bestDist = Infinity;

    for (const [leaderId, members] of squadMembers.entries()) {
      if (members.length >= BOT_CONFIG.squadSizeMax) continue;
      const leader = players.get(leaderId);
      if (!leader) continue;
      const dist = Math.hypot(bot.x - leader.x, bot.y - leader.y);
      const roleBonus = members.some(
        (mId) => players.get(mId)?.role === bot.role
      )
        ? 250
        : 0;
      if (dist + roleBonus < bestDist) {
        bestDist = dist + roleBonus;
        joinedLeaderId = leaderId;
      }
    }

    if (joinedLeaderId) {
      link.squadLeaderId = joinedLeaderId;
      squadMembers.get(joinedLeaderId)!.push(bot.id);
    } else {
      link.squadLeaderId = bot.id;
      squadMembers.set(bot.id, [bot.id]);
    }
  }
}
