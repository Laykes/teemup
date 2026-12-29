import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { CONFIG_VERSION, TICK_RATE } from '../../shared/config.js';
import {
  parseClientMessage,
  type ServerMessage,
} from '../../shared/protocol.js';
import { getClientIp } from '../http/clientIp.js';
import { extractGuestToken } from '../http/cookies.js';
import { isOriginAllowed } from '../http/originPolicy.js';
import { RateLimiter } from '../http/rateLimiter.js';
import type { RoomManager } from '../roomManager.js';
import type { AuthService } from '../services/authService.js';
import type { GuestProgressService } from '../services/guestProgressService.js';
import type { ShopService } from '../services/shopService.js';

export const WS_MAX_PAYLOAD_BYTES = 4096;
export const WS_MAX_CONNECTIONS_PER_IP = 10;
export const WS_MAX_PINGS_PER_SEC = 5;
export const WS_MAX_CHOOSE_PERK_PER_SEC = 5;
export const WS_MAX_JOINS_PER_IP_PER_MIN = 10;
export const WS_JOIN_COOLDOWN_MS = 10_000;
export const WS_MAX_RAW_MESSAGES_PER_SEC = 80;
export const WS_HEARTBEAT_INTERVAL_MS = 30_000;
export const WS_CLOSE_SESSION_REPLACED = 4001;
export const WS_CLOSE_GUEST_CLAIMED = 4002;

export interface JoinIdentityResult {
  userId?: string;
  guestTokenOut?: string;
  guestTokenHash?: string;
  equippedSkin: string;
  equippedTrail: string;
  activeRunBoosts: string[];
  talentRanks: Record<string, number>;
}

export interface JoinIdentityDeps {
  authService: Pick<AuthService, 'getSessionFromCookieHeader'>;
  guestProgressService: GuestProgressService;
  shopService: Pick<
    ShopService,
    'getPlayerCosmetics' | 'consumeActiveBoostsForRun'
  >;
}

/**
 * Resolves a joining socket's player identity (authenticated profile + cosmetics +
 * consumed boosts + talents, or guest token + default loadout) without leaking boosts if
 * the socket closes during async session verification.
 */
export async function resolveJoinIdentity(
  deps: JoinIdentityDeps,
  params: {
    cookieHeader?: string;
    guestToken?: string;
    isAborted?: () => boolean;
  }
): Promise<JoinIdentityResult | null> {
  const resolvedSession = params.cookieHeader
    ? await deps.authService.getSessionFromCookieHeader(params.cookieHeader)
    : null;

  if (params.isAborted?.()) {
    return null;
  }

  if (resolvedSession) {
    const userId = resolvedSession.profile.id;
    const cosmetics = await deps.shopService.getPlayerCosmetics(userId);
    if (params.isAborted?.()) {
      return null;
    }
    const activeRunBoosts = await deps.shopService.consumeActiveBoostsForRun(
      userId
    );
    return {
      userId,
      equippedSkin: cosmetics?.equippedSkin ?? 'default',
      equippedTrail: cosmetics?.equippedTrail ?? 'none',
      activeRunBoosts,
      talentRanks: { ...(resolvedSession.profile.talentRanks ?? {}) },
    };
  }

  const { token } = extractGuestToken(
    { cookieHeader: params.cookieHeader, bodyToken: params.guestToken },
    ['cookie', 'body']
  );
  if (params.isAborted?.()) {
    return null;
  }

  const guest = await deps.guestProgressService.ensureGuestToken(
    token || undefined
  );
  if (params.isAborted?.()) {
    return null;
  }

  return {
    guestTokenOut: guest.guestToken,
    guestTokenHash: guest.guestTokenHash,
    equippedSkin: 'default',
    equippedTrail: 'none',
    activeRunBoosts: [],
    talentRanks: {},
  };
}

interface ClientSession {
  ws: WebSocket;
  playerId: string | null;
  roomId: string | null;
  identityKey: string | null;
  cookieHeader?: string;
  clientIp: string;
  isAlive: boolean;
  cleanedUp: boolean;
  joining: boolean;
}

export interface WsGatewayDeps {
  server: http.Server;
  roomManager: RoomManager;
  authService: AuthService;
  guestProgressService: GuestProgressService;
  shopService: ShopService;
}

export interface WsGatewayOptions {
  allowedOrigins?: string[];
  trustedProxies?: boolean | string[];
  maxWsPayloadBytes?: number;
  maxConnectionsPerIp?: number;
  maxJoinsPerIpPerMinute?: number;
  maxWsMessagesPerSec?: number;
  wsHeartbeatIntervalMs?: number;
}

export interface WsGateway {
  wss: WebSocketServer;
  start: () => void;
  sendToPlayer: (roomId: string, playerId: string, msg: ServerMessage) => void;
  disconnectGuestSession: (guestTokenHash: string) => boolean;
  getActiveConnectionCount: (clientIp?: string) => number;
  close: () => Promise<void>;
}

function sendMessage(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function buildIdentityKey(identity: JoinIdentityResult): string | null {
  if (identity.userId) return `user:${identity.userId}`;
  if (identity.guestTokenHash) return `guest:${identity.guestTokenHash}`;
  return null;
}

export function createWsGateway(
  deps: WsGatewayDeps,
  options: WsGatewayOptions = {}
): WsGateway {
  const { server, roomManager, authService, guestProgressService, shopService } =
    deps;

  const maxWsPayloadBytes = options.maxWsPayloadBytes ?? WS_MAX_PAYLOAD_BYTES;
  const maxConnectionsPerIp =
    options.maxConnectionsPerIp ?? WS_MAX_CONNECTIONS_PER_IP;
  const maxJoinsPerIpPerMinute =
    options.maxJoinsPerIpPerMinute ?? WS_MAX_JOINS_PER_IP_PER_MIN;
  const maxWsMessagesPerSec =
    options.maxWsMessagesPerSec ?? WS_MAX_RAW_MESSAGES_PER_SEC;
  const heartbeatIntervalMs =
    options.wsHeartbeatIntervalMs ?? WS_HEARTBEAT_INTERVAL_MS;

  const activeSessions = new Set<ClientSession>();
  const sessionsByPlayerKey = new Map<string, WebSocket>();
  const activeSessionByIdentity = new Map<string, ClientSession>();
  const activeConnectionsByIp = new Map<string, number>();
  const joinIpRateLimiter = new RateLimiter(60_000, maxJoinsPerIpPerMinute);

  let heartbeatTimer: NodeJS.Timeout | null = null;

  const decrementIpConnections = (clientIp: string) => {
    const count = activeConnectionsByIp.get(clientIp) ?? 0;
    if (count <= 1) {
      activeConnectionsByIp.delete(clientIp);
    } else {
      activeConnectionsByIp.set(clientIp, count - 1);
    }
  };

  const evictSessionPlayer = (session: ClientSession) => {
    if (
      session.identityKey &&
      activeSessionByIdentity.get(session.identityKey) === session
    ) {
      activeSessionByIdentity.delete(session.identityKey);
    }
    session.identityKey = null;

    if (session.playerId && session.roomId) {
      const playerKey = `${session.roomId}:${session.playerId}`;
      if (sessionsByPlayerKey.get(playerKey) === session.ws) {
        sessionsByPlayerKey.delete(playerKey);
      }
      roomManager.removePlayer(session.roomId, session.playerId);
      session.playerId = null;
      session.roomId = null;
    }
  };

  const closeSessionWithCode = (
    session: ClientSession,
    code: number,
    reason: string
  ) => {
    evictSessionPlayer(session);
    try {
      if (
        session.ws.readyState === WebSocket.OPEN ||
        session.ws.readyState === WebSocket.CONNECTING
      ) {
        session.ws.close(code, reason);
      }
    } catch {
      // Ignore close errors on already-closing sockets
    }
  };

  const wss = new WebSocketServer({
    server,
    maxPayload: maxWsPayloadBytes,
    verifyClient: (info, cb) => {
      if (!isOriginAllowed(info.req, options.allowedOrigins)) {
        cb(false, 403, 'Forbidden Origin');
        return;
      }

      const clientIp = getClientIp(info.req, options.trustedProxies);
      const currentConnections = activeConnectionsByIp.get(clientIp) ?? 0;
      if (currentConnections >= maxConnectionsPerIp) {
        cb(false, 429, 'Too Many Connections');
        return;
      }

      cb(true);
    },
  });

  wss.on('connection', (ws, req) => {
    const clientIp = getClientIp(req, options.trustedProxies);
    const currentConnections = activeConnectionsByIp.get(clientIp) ?? 0;
    if (currentConnections >= maxConnectionsPerIp) {
      ws.close(1008, 'Too many connections');
      return;
    }
    activeConnectionsByIp.set(clientIp, currentConnections + 1);

    const session: ClientSession = {
      ws,
      playerId: null,
      roomId: null,
      identityKey: null,
      cookieHeader: req.headers.cookie,
      clientIp,
      isAlive: true,
      cleanedUp: false,
      joining: false,
    };
    activeSessions.add(session);

    const rawMessageRateLimiter = new RateLimiter(1_000, maxWsMessagesPerSec);
    const pingRateLimiter = new RateLimiter(1_000, WS_MAX_PINGS_PER_SEC);
    const choosePerkRateLimiter = new RateLimiter(
      1_000,
      WS_MAX_CHOOSE_PERK_PER_SEC
    );
    const joinSessionRateLimiter = new RateLimiter(WS_JOIN_COOLDOWN_MS, 1);

    ws.on('pong', () => {
      session.isAlive = true;
    });

    ws.on('error', () => {
      // Prevent unhandled WebSocket errors (e.g. maxPayload exceeded) from crashing the server
    });

    ws.on('message', async (data) => {
      try {
        // Pre-parse message rate limit protects against JSON.parse CPU DoS.
        if (!rawMessageRateLimiter.isAllowed('msg', maxWsMessagesPerSec)) {
          sendMessage(ws, {
            type: 'error',
            code: 'RATE_LIMITED',
            message: 'Too many messages.',
          });
          return;
        }

        const raw = typeof data === 'string' ? data : data.toString('utf-8');
        const msg = parseClientMessage(raw);
        if (!msg) {
          sendMessage(ws, {
            type: 'error',
            code: 'INVALID_MESSAGE',
            message: 'Unknown or invalid message format.',
          });
          return;
        }

        if (msg.type === 'ping') {
          if (!pingRateLimiter.isAllowed('ping', WS_MAX_PINGS_PER_SEC)) {
            sendMessage(ws, {
              type: 'error',
              code: 'RATE_LIMITED',
              message: 'Too many ping requests.',
            });
            return;
          }
          sendMessage(ws, { type: 'pong', t: msg.t });
          return;
        }

        if (msg.type === 'join') {
          if (
            !joinSessionRateLimiter.isAllowed('join', 1) ||
            !joinIpRateLimiter.isAllowed(clientIp, maxJoinsPerIpPerMinute)
          ) {
            sendMessage(ws, {
              type: 'error',
              code: 'RATE_LIMITED',
              message: 'Too many join requests.',
            });
            return;
          }

          if ((session.playerId && session.roomId) || session.joining) {
            sendMessage(ws, {
              type: 'error',
              code: 'ALREADY_JOINED',
              message: 'Already joined a room.',
            });
            return;
          }

          session.joining = true;
          try {
            const identity = await resolveJoinIdentity(
              {
                authService,
                guestProgressService,
                shopService,
              },
              {
                cookieHeader: session.cookieHeader,
                guestToken: msg.guestToken,
                isAborted: () =>
                  session.cleanedUp || ws.readyState !== WebSocket.OPEN,
              }
            );

            if (!identity || session.cleanedUp || ws.readyState !== WebSocket.OPEN) {
              return;
            }

            // Enforce single active session per userId / guestTokenHash.
            const identityKey = buildIdentityKey(identity);
            if (identityKey) {
              const previousSession = activeSessionByIdentity.get(identityKey);
              if (previousSession && previousSession !== session) {
                closeSessionWithCode(
                  previousSession,
                  WS_CLOSE_SESSION_REPLACED,
                  'Session replaced'
                );
              }
            }

            const { room, player } = roomManager.joinPlayer({
              name: msg.name,
              role: msg.role,
              userId: identity.userId,
              guestTokenHash: identity.guestTokenHash,
              equippedSkin: identity.equippedSkin,
              equippedTrail: identity.equippedTrail,
              activeRunBoosts: identity.activeRunBoosts,
              talentRanks: identity.talentRanks,
            });

            session.playerId = player.id;
            session.roomId = room.roomId;
            session.identityKey = identityKey;
            if (identityKey) {
              activeSessionByIdentity.set(identityKey, session);
            }
            sessionsByPlayerKey.set(`${room.roomId}:${player.id}`, ws);

            sendMessage(ws, {
              type: 'welcome',
              playerId: player.id,
              roomId: room.roomId,
              tickRate: TICK_RATE,
              configVersion: CONFIG_VERSION,
              guestToken: identity.guestTokenOut,
            });
          } catch (err) {
            console.error('[WS] Failed to join room:', err);
            if (!session.cleanedUp && ws.readyState === WebSocket.OPEN) {
              sendMessage(ws, {
                type: 'error',
                code: 'JOIN_FAILED',
                message: 'Failed to join room.',
              });
            }
          } finally {
            session.joining = false;
          }
          return;
        }

        if (msg.type === 'input') {
          if (!session.playerId || !session.roomId) return;
          const room = roomManager.getRoom(session.roomId);
          if (!room) return;
          room.queuePlayerInput(session.playerId, msg);
          return;
        }

        if (msg.type === 'choose_perk') {
          if (
            !choosePerkRateLimiter.isAllowed(
              'choose_perk',
              WS_MAX_CHOOSE_PERK_PER_SEC
            )
          ) {
            sendMessage(ws, {
              type: 'error',
              code: 'RATE_LIMITED',
              message: 'Too many perk selections.',
            });
            return;
          }
          if (!session.playerId || !session.roomId) return;
          const room = roomManager.getRoom(session.roomId);
          if (!room) return;
          room.choosePlayerPerk(session.playerId, msg.perkId);
          return;
        }
      } catch (err) {
        console.error('[WS] Unhandled message error:', err);
      }
    });

    ws.on('close', () => {
      if (session.cleanedUp) return;
      session.cleanedUp = true;
      activeSessions.delete(session);
      decrementIpConnections(clientIp);
      evictSessionPlayer(session);
    });
  });

  const start = () => {
    if (heartbeatIntervalMs <= 0 || heartbeatTimer) return;
    heartbeatTimer = setInterval(() => {
      for (const session of activeSessions) {
        if (!session.isAlive) {
          try {
            session.ws.terminate();
          } catch {
            // Ignore termination errors
          }
          continue;
        }

        session.isAlive = false;
        try {
          if (session.ws.readyState === WebSocket.OPEN) {
            session.ws.ping();
          }
        } catch {
          // Ignore ping errors on closing sockets
        }
      }
    }, heartbeatIntervalMs);
    heartbeatTimer.unref?.();
  };

  const sendToPlayer = (
    roomId: string,
    playerId: string,
    msg: ServerMessage
  ) => {
    const ws = sessionsByPlayerKey.get(`${roomId}:${playerId}`);
    if (ws && ws.readyState === WebSocket.OPEN) {
      sendMessage(ws, msg);
    }
  };

  const disconnectGuestSession = (guestTokenHash: string): boolean => {
    const existing = activeSessionByIdentity.get(`guest:${guestTokenHash}`);
    if (!existing) return false;
    closeSessionWithCode(
      existing,
      WS_CLOSE_GUEST_CLAIMED,
      'Guest progress claimed'
    );
    return true;
  };

  const getActiveConnectionCount = (clientIp?: string): number => {
    if (clientIp !== undefined) {
      return activeConnectionsByIp.get(clientIp) ?? 0;
    }
    return activeSessions.size;
  };

  const close = async () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }

    for (const client of wss.clients) {
      try {
        client.close(1001, 'Server shutting down');
      } catch {
        // Ignore sockets already closing
      }
    }

    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
  };

  return {
    wss,
    start,
    sendToPlayer,
    disconnectGuestSession,
    getActiveConnectionCount,
    close,
  };
}
