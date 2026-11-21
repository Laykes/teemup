import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  CONFIG_VERSION,
  SERVER_PORT,
  TICK_RATE,
} from '../shared/config.js';
import {
  parseClientMessage,
  type ServerMessage,
} from '../shared/protocol.js';
import {
  createApiRateLimiters,
  createApiRouter,
  getClientIp,
  RateLimiter,
} from './api/index.js';
import { RoomManager } from './roomManager.js';
import { AuthService } from './services/authService.js';
import { BattlePassService } from './services/battlePassService.js';
import {
  GuestProgressService,
  resolveJoinIdentity,
} from './services/guestProgressService.js';
import { RewardService } from './services/rewardService.js';
import { ShopService } from './services/shopService.js';
import {
  createStorageRepositoryFromEnv,
  type IStorageRepository,
} from './services/storageRepository.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientDistDir = path.resolve(__dirname, '../../dist/client');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export const WS_MAX_PAYLOAD_BYTES = 4096;
export const WS_MAX_CONNECTIONS_PER_IP = 10;
export const WS_MAX_PINGS_PER_SEC = 5;
export const WS_MAX_CHOOSE_PERK_PER_SEC = 5;
export const WS_MAX_JOINS_PER_IP_PER_MIN = 10;
export const WS_JOIN_COOLDOWN_MS = 10_000;
export const GUEST_CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
export const GRACEFUL_SHUTDOWN_TIMEOUT_MS = 10_000;

export function isWsOriginAllowed(
  req: http.IncomingMessage,
  allowedOriginsConfig?: string[]
): boolean {
  const rawOrigin = req.headers.origin;
  const envOrigins = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().toLowerCase())
    .filter(Boolean);
  const configuredOrigins = (allowedOriginsConfig ?? envOrigins).map((o) =>
    o.trim().toLowerCase()
  );

  if (!rawOrigin) {
    if (
      process.env.NODE_ENV === 'production' ||
      configuredOrigins.length > 0
    ) {
      return false;
    }
    return true;
  }

  if (typeof rawOrigin !== 'string' || rawOrigin === 'null') {
    return false;
  }

  let originUrl: URL;
  try {
    originUrl = new URL(rawOrigin);
  } catch {
    return false;
  }

  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
    return false;
  }

  const normalizedOrigin = originUrl.origin.toLowerCase();
  const originHost = originUrl.host.toLowerCase();

  if (configuredOrigins.length > 0) {
    return configuredOrigins.some(
      (allowed) => allowed === normalizedOrigin || allowed === originHost
    );
  }

  const reqHost = (req.headers.host ?? '').trim().toLowerCase();
  if (!reqHost) {
    return false;
  }

  if (originHost === reqHost) {
    return true;
  }

  // Allow Vite dev server origin when running locally outside production
  if (
    process.env.NODE_ENV !== 'production' &&
    (originHost === 'localhost:5173' || originHost === '127.0.0.1:5173') &&
    (reqHost.startsWith('localhost:') || reqHost.startsWith('127.0.0.1:'))
  ) {
    return true;
  }

  return false;
}

interface ClientSession {
  ws: WebSocket;
  playerId: string | null;
  roomId: string | null;
  cookieHeader?: string;
  clientIp: string;
}

function serveStaticAsset(
  pathname: string,
  res: http.ServerResponse,
  staticDir = clientDistDir
): boolean {
  if (!fs.existsSync(staticDir)) {
    return false;
  }

  const resolvedRoot = path.resolve(staticDir);
  let safePath = path
    .normalize(pathname)
    .replace(/^(\.\.(\/|\\|$))+/, '');
  if (safePath === '/' || safePath === '') {
    safePath = '/index.html';
  }
  const filePath = path.resolve(resolvedRoot, safePath.replace(/^[/\\]+/, ''));
  if (!filePath.startsWith(resolvedRoot + path.sep)) {
    return false;
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(filePath).pipe(res);
    return true;
  }

  const indexHtml = path.join(staticDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(indexHtml).pipe(res);
    return true;
  }

  return false;
}

export interface GameServerOptions {
  port?: number;
  storageRepository?: IStorageRepository;
  trustedProxies?: boolean | string[];
  allowedOrigins?: string[];
  maxWsPayloadBytes?: number;
  maxConnectionsPerIp?: number;
  maxJoinsPerIpPerMinute?: number;
  guestCleanupIntervalMs?: number;
}

export function createGameServer(
  portOrOptions: number | GameServerOptions = SERVER_PORT
) {
  const options: GameServerOptions =
    typeof portOrOptions === 'number'
      ? { port: portOrOptions }
      : portOrOptions;

  const port = options.port ?? SERVER_PORT;
  const storageRepo =
    options.storageRepository ?? createStorageRepositoryFromEnv();

  const authService = new AuthService(storageRepo, {
    trustedOrigins: options.allowedOrigins,
    trustedProxies: options.trustedProxies,
  });
  const guestProgressService = new GuestProgressService(storageRepo);
  const shopService = new ShopService(storageRepo);
  const battlePassService = new BattlePassService(storageRepo);
  const rewardService = new RewardService(storageRepo);
  const apiRateLimiters = createApiRateLimiters();

  const sessionsByPlayerKey = new Map<string, WebSocket>();

  const roomManager = new RoomManager(
    (roomId, playerId, snapshot) => {
      const ws = sessionsByPlayerKey.get(`${roomId}:${playerId}`);
      if (ws && ws.readyState === WebSocket.OPEN) {
        sendMessage(ws, snapshot);
      }
    },
    (roomId, playerId, minimap) => {
      const ws = sessionsByPlayerKey.get(`${roomId}:${playerId}`);
      if (ws && ws.readyState === WebSocket.OPEN) {
        sendMessage(ws, minimap);
      }
    },
    {
      onRewardPlayersBatch: rewardService.createBatchCallback(),
      consumePlayerRunBoosts: (userId: string) =>
        shopService.consumeActiveBoostsForRun(userId),
      resolvePlayerCosmetics: (userId: string) =>
        shopService.getPlayerCosmetics(userId),
    }
  );

  const apiRouter = createApiRouter({
    authService,
    guestProgressService,
    shopService,
    battlePassService,
    roomManager,
    trustedProxies: options.trustedProxies,
    rateLimiters: apiRateLimiters,
  });

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(
      req.url ?? '/',
      `http://${req.headers.host ?? 'localhost'}`
    );

    if (await apiRouter.handleRequest(req, res, reqUrl)) {
      return;
    }

    if (serveStaticAsset(reqUrl.pathname, res)) {
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });

  const maxWsPayloadBytes =
    options.maxWsPayloadBytes ?? WS_MAX_PAYLOAD_BYTES;
  const maxConnectionsPerIp =
    options.maxConnectionsPerIp ?? WS_MAX_CONNECTIONS_PER_IP;
  const maxJoinsPerIpPerMinute =
    options.maxJoinsPerIpPerMinute ?? WS_MAX_JOINS_PER_IP_PER_MIN;

  const activeConnectionsByIp = new Map<string, number>();
  const joinIpRateLimiter = new RateLimiter(60_000, maxJoinsPerIpPerMinute);

  const wss = new WebSocketServer({
    server,
    maxPayload: maxWsPayloadBytes,
    verifyClient: (info, cb) => {
      if (!isWsOriginAllowed(info.req, options.allowedOrigins)) {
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
      cookieHeader: req.headers.cookie,
      clientIp,
    };

    const pingRateLimiter = new RateLimiter(1_000, WS_MAX_PINGS_PER_SEC);
    const choosePerkRateLimiter = new RateLimiter(
      1_000,
      WS_MAX_CHOOSE_PERK_PER_SEC
    );
    const joinSessionRateLimiter = new RateLimiter(WS_JOIN_COOLDOWN_MS, 1);
    let cleanedUp = false;
    let joining = false;

    ws.on('error', () => {
      // Prevent unhandled WebSocket errors (e.g. maxPayload exceeded) from crashing the server
    });

    ws.on('message', async (data) => {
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

        if ((session.playerId && session.roomId) || joining) {
          sendMessage(ws, {
            type: 'error',
            code: 'ALREADY_JOINED',
            message: 'Already joined a room.',
          });
          return;
        }

        joining = true;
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
              isAborted: () => cleanedUp || ws.readyState !== WebSocket.OPEN,
            }
          );

          if (!identity) {
            return;
          }

          const { room, player } = roomManager.joinPlayer({
            name: msg.name,
            role: msg.role,
            userId: identity.userId,
            guestTokenHash: identity.guestTokenHash,
            equippedSkin: identity.equippedSkin,
            equippedTrail: identity.equippedTrail,
            activeRunBoosts: identity.activeRunBoosts,
          });

          session.playerId = player.id;
          session.roomId = room.roomId;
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
          if (!cleanedUp && ws.readyState === WebSocket.OPEN) {
            sendMessage(ws, {
              type: 'error',
              code: 'JOIN_FAILED',
              message:
                err instanceof Error ? err.message : 'Failed to join room.',
            });
          }
        } finally {
          joining = false;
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
    });

    ws.on('close', () => {
      if (cleanedUp) return;
      cleanedUp = true;

      const count = activeConnectionsByIp.get(clientIp) ?? 0;
      if (count <= 1) {
        activeConnectionsByIp.delete(clientIp);
      } else {
        activeConnectionsByIp.set(clientIp, count - 1);
      }

      if (session.playerId && session.roomId) {
        sessionsByPlayerKey.delete(`${session.roomId}:${session.playerId}`);
        roomManager.removePlayer(session.roomId, session.playerId);
      }
    });
  });

  roomManager.startLoop();

  const guestCleanupIntervalMs =
    options.guestCleanupIntervalMs ?? GUEST_CLEANUP_INTERVAL_MS;
  let guestCleanupTimer: NodeJS.Timeout | null = null;
  let closePromise: Promise<void> | null = null;

  return {
    server,
    wss,
    roomManager,
    storageRepo,
    authService,
    guestProgressService,
    shopService,
    battlePassService,
    rewardService,
    apiRateLimiters,
    listen: async () => {
      await storageRepo.init();
      await authService.init();

      if (guestCleanupIntervalMs > 0 && !guestCleanupTimer) {
        guestCleanupTimer = setInterval(() => {
          void guestProgressService.cleanupExpiredGuests().catch((err) => {
            console.error('[Server] Periodic guest cleanup failed:', err);
          });
        }, guestCleanupIntervalMs);
        guestCleanupTimer.unref?.();
      }

      await new Promise<void>((resolve) => {
        server.listen(port, () => {
          console.log(`[Server] Listening on http://localhost:${port}`);
          resolve();
        });
      });
    },
    close: () => {
      if (closePromise) {
        return closePromise;
      }

      closePromise = (async () => {
        if (guestCleanupTimer) {
          clearInterval(guestCleanupTimer);
          guestCleanupTimer = null;
        }
        roomManager.stopLoop();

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

        if (server.listening) {
          server.closeIdleConnections?.();
          await new Promise<void>((resolve) => {
            server.close(() => resolve());
          });
        }

        try {
          await roomManager.flushPendingTasks();
          await rewardService.flush();
          await authService.close();
        } finally {
          await storageRepo.close();
        }
      })();

      return closePromise;
    },
  };
}

function sendMessage(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

export interface GracefulShutdownOptions {
  timeoutMs?: number;
  exit?: (code: number) => void;
  processRef?: Pick<NodeJS.Process, 'on' | 'off'>;
}

export function installGracefulShutdown(
  app: { close: () => Promise<void> },
  options: GracefulShutdownOptions = {}
): () => void {
  const timeoutMs = options.timeoutMs ?? GRACEFUL_SHUTDOWN_TIMEOUT_MS;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const proc = options.processRef ?? process;
  let shuttingDown = false;

  const handleSignal = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Server] Received ${signal}, shutting down gracefully...`);

    const forceTimer = setTimeout(() => {
      console.error(
        `[Server] Graceful shutdown timed out after ${timeoutMs}ms; forcing exit.`
      );
      exit(1);
    }, timeoutMs);
    forceTimer.unref?.();

    app
      .close()
      .then(() => {
        clearTimeout(forceTimer);
        exit(0);
      })
      .catch((err) => {
        clearTimeout(forceTimer);
        console.error('[Server] Error during graceful shutdown:', err);
        exit(1);
      });
  };

  proc.on('SIGINT', handleSignal);
  proc.on('SIGTERM', handleSignal);

  return () => {
    proc.off('SIGINT', handleSignal);
    proc.off('SIGTERM', handleSignal);
  };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const port = Number(process.env.PORT ?? SERVER_PORT);
  const app = createGameServer(port);
  installGracefulShutdown(app);
  app.listen().catch((err) => {
    console.error('[Fatal Server Startup Error]', err);
    process.exit(1);
  });
}
