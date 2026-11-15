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
  getClientIp,
  handleApiRoute,
  parseCookies,
  RateLimiter,
} from './api/index.js';
import { RoomManager } from './roomManager.js';
import { AuthService } from './services/authService.js';
import { BattlePassService } from './services/battlePassService.js';
import { RewardService } from './services/rewardService.js';
import { ShopService } from './services/shopService.js';
import {
  type AccountProfile,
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

export interface GameServerOptions {
  port?: number;
  storageRepository?: IStorageRepository;
  trustedProxies?: boolean | string[];
  allowedOrigins?: string[];
  maxWsPayloadBytes?: number;
  maxConnectionsPerIp?: number;
  maxJoinsPerIpPerMinute?: number;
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

  const authService = new AuthService(storageRepo);
  const shopService = new ShopService(storageRepo);
  const battlePassService = new BattlePassService(storageRepo);
  const rewardService = new RewardService(storageRepo);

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

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(
      req.url ?? '/',
      `http://${req.headers.host ?? 'localhost'}`
    );

    // 1. API routes
    try {
      const handled = await handleApiRoute(req, res, reqUrl, {
        authService,
        shopService,
        battlePassService,
        storageRepo,
        roomManager,
        trustedProxies: options.trustedProxies,
      });
      if (handled) return;
    } catch (err) {
      console.error('[Server API Error]', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'INTERNAL_ERROR' }));
      return;
    }

    // 2. Health check
    if (reqUrl.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          rooms: roomManager.rooms.size,
          configVersion: CONFIG_VERSION,
        })
      );
      return;
    }

    // 3. Serve static frontend from dist/client in production
    if (fs.existsSync(clientDistDir)) {
      let safePath = path
        .normalize(reqUrl.pathname)
        .replace(/^(\.\.(\/|\\|$))+/, '');
      if (safePath === '/' || safePath === '') {
        safePath = '/index.html';
      }
      const filePath = path.join(clientDistDir, safePath);

      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': contentType });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      const indexHtml = path.join(clientDistDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        fs.createReadStream(indexHtml).pipe(res);
        return;
      }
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

    ws.on('error', () => {
      // Prevent unhandled WebSocket errors (e.g. maxPayload exceeded) from crashing the server
    });

    ws.on('message', (data) => {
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

        if (session.playerId && session.roomId) {
          sendMessage(ws, {
            type: 'error',
            code: 'ALREADY_JOINED',
            message: 'Already joined a room.',
          });
          return;
        }

        const cookies = parseCookies(session.cookieHeader);
        let user: AccountProfile | null = null;
        if (cookies.ta_session) {
          user = authService.verifySession(cookies.ta_session);
        }

        let guestTokenOut: string | undefined;
        let userId: string | undefined;
        let guestTokenHash: string | undefined;
        let equippedSkin = 'default';
        let equippedTrail = 'none';
        let activeRunBoosts: string[] = [];

        if (user) {
          userId = user.id;
          const cosmetics = shopService.getPlayerCosmetics(user.id);
          if (cosmetics) {
            equippedSkin = cosmetics.equippedSkin;
            equippedTrail = cosmetics.equippedTrail;
          }
          activeRunBoosts = shopService.consumeActiveBoostsForRun(user.id);
        } else {
          const guest = authService.ensureGuestToken(msg.guestToken);
          guestTokenOut = guest.guestToken;
          guestTokenHash = guest.guestTokenHash;
        }

        const { room, player } = roomManager.joinPlayer({
          name: msg.name,
          role: msg.role,
          userId,
          guestTokenHash,
          equippedSkin,
          equippedTrail,
          activeRunBoosts,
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
          guestToken: guestTokenOut,
        });
        return;
      }

      if (msg.type === 'input') {
        if (!session.playerId || !session.roomId) return;
        const room = roomManager.rooms.get(session.roomId);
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
        const room = roomManager.rooms.get(session.roomId);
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

  return {
    server,
    wss,
    roomManager,
    storageRepo,
    authService,
    shopService,
    battlePassService,
    rewardService,
    listen: async () => {
      await storageRepo.init?.();
      await new Promise<void>((resolve) => {
        server.listen(port, () => {
          console.log(`[Server] Listening on http://localhost:${port}`);
          resolve();
        });
      });
    },
    close: () =>
      new Promise<void>((resolve) => {
        roomManager.stopLoop();
        wss.close(() => {
          server.close(async () => {
            await storageRepo.close();
            resolve();
          });
        });
      }),
  };
}

function sendMessage(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const port = Number(process.env.PORT ?? SERVER_PORT);
  const app = createGameServer(port);
  app.listen().catch((err) => {
    console.error('[Fatal Server Startup Error]', err);
    process.exit(1);
  });
}
