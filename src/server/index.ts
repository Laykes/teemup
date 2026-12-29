import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVER_PORT } from '../shared/config.js';
import { createApiRateLimiters, createApiRouter } from './api/index.js';
import { isOriginAllowed } from './http/originPolicy.js';
import { serveStaticAsset } from './http/staticAssets.js';
import { RoomManager } from './roomManager.js';
import { AuthService } from './services/authService.js';
import { BattlePassService } from './services/battlePassService.js';
import { GuestProgressService } from './services/guestProgressService.js';
import { RewardService } from './services/rewardService.js';
import { ShopService } from './services/shopService.js';
import { TalentService } from './services/talentService.js';
import {
  createStorageRepositoryFromEnv,
  type IStorageRepository,
} from './services/storageRepository.js';
import {
  createWsGateway,
  WS_CLOSE_GUEST_CLAIMED,
  WS_CLOSE_SESSION_REPLACED,
  WS_HEARTBEAT_INTERVAL_MS,
  WS_JOIN_COOLDOWN_MS,
  WS_MAX_CHOOSE_PERK_PER_SEC,
  WS_MAX_CONNECTIONS_PER_IP,
  WS_MAX_JOINS_PER_IP_PER_MIN,
  WS_MAX_PAYLOAD_BYTES,
  WS_MAX_PINGS_PER_SEC,
  WS_MAX_RAW_MESSAGES_PER_SEC,
  type WsGateway,
} from './ws/wsGateway.js';

const __filename = fileURLToPath(import.meta.url);

export const GUEST_CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
export const GRACEFUL_SHUTDOWN_TIMEOUT_MS = 10_000;

export {
  isOriginAllowed,
  isOriginAllowed as isWsOriginAllowed,
  WS_CLOSE_GUEST_CLAIMED,
  WS_CLOSE_SESSION_REPLACED,
  WS_HEARTBEAT_INTERVAL_MS,
  WS_JOIN_COOLDOWN_MS,
  WS_MAX_CHOOSE_PERK_PER_SEC,
  WS_MAX_CONNECTIONS_PER_IP,
  WS_MAX_JOINS_PER_IP_PER_MIN,
  WS_MAX_PAYLOAD_BYTES,
  WS_MAX_PINGS_PER_SEC,
  WS_MAX_RAW_MESSAGES_PER_SEC,
};

function parseRequestUrl(req: http.IncomingMessage): URL | null {
  const rawUrl = req.url ?? '/';
  const rawHost =
    typeof req.headers.host === 'string' && req.headers.host.trim()
      ? req.headers.host.trim()
      : 'localhost';
  if (/[\s/@\\]/.test(rawHost)) {
    return null;
  }
  try {
    return new URL(rawUrl, `http://${rawHost}`);
  } catch {
    return null;
  }
}

export interface GameServerOptions {
  port?: number;
  storageRepository?: IStorageRepository;
  trustedProxies?: boolean | string[];
  allowedOrigins?: string[];
  maxWsPayloadBytes?: number;
  maxConnectionsPerIp?: number;
  maxJoinsPerIpPerMinute?: number;
  maxWsMessagesPerSec?: number;
  wsHeartbeatIntervalMs?: number;
  guestCleanupIntervalMs?: number;
  staticDir?: string;
}

/** Composition Root wiring storage, domain services, RoomManager, HTTP API, and WS Gateway. */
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
  const talentService = new TalentService(storageRepo);
  const rewardService = new RewardService(storageRepo);
  const apiRateLimiters = createApiRateLimiters();

  let wsGateway!: WsGateway;

  const roomManager = new RoomManager(
    (roomId, playerId, snapshot) => {
      wsGateway.sendToPlayer(roomId, playerId, snapshot);
    },
    (roomId, playerId, minimap) => {
      wsGateway.sendToPlayer(roomId, playerId, minimap);
    },
    {
      onRewardPlayersBatch: rewardService.createBatchCallback(),
      onFlushGlobalXp: (deltas) => rewardService.enqueueGlobalXpDeltas(deltas),
      consumePlayerRunBoosts: (userId: string) =>
        shopService.consumeActiveBoostsForRun(userId),
      resolvePlayerCosmetics: (userId: string) =>
        shopService.getPlayerCosmetics(userId),
      resolvePlayerTalents: async (userId: string) => {
        const res = await talentService.getAccountTalents(userId);
        return res ? res.talentRanks : null;
      },
    }
  );

  const apiRouter = createApiRouter({
    authService,
    guestProgressService,
    shopService,
    battlePassService,
    talentService,
    roomManager,
    trustedProxies: options.trustedProxies,
    allowedOrigins: options.allowedOrigins,
    rateLimiters: apiRateLimiters,
    onGuestClaimed: (guestTokenHash) => {
      wsGateway.disconnectGuestSession(guestTokenHash);
    },
  });

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = parseRequestUrl(req);
      if (!reqUrl) {
        res.writeHead(400, {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(
          JSON.stringify({
            error: 'BAD_REQUEST',
            message: 'Malformed request URL or Host header.',
          })
        );
        return;
      }

      if (await apiRouter.handleRequest(req, res, reqUrl)) {
        return;
      }

      if (await serveStaticAsset(req, res, reqUrl.pathname, options.staticDir)) {
        return;
      }

      const method = (req.method ?? 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, {
          'Content-Type': 'text/plain; charset=utf-8',
          Allow: 'GET, HEAD',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end('Method Not Allowed');
        return;
      }

      res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end('Not Found');
    } catch (err) {
      console.error('[Server] Unhandled HTTP request error:', err);
      if (!res.headersSent) {
        res.writeHead(500, {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(
          JSON.stringify({
            error: 'INTERNAL_ERROR',
            message: 'Internal server error.',
          })
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  wsGateway = createWsGateway(
    {
      server,
      roomManager,
      authService,
      guestProgressService,
      shopService,
    },
    {
      allowedOrigins: options.allowedOrigins,
      trustedProxies: options.trustedProxies,
      maxWsPayloadBytes: options.maxWsPayloadBytes,
      maxConnectionsPerIp: options.maxConnectionsPerIp,
      maxJoinsPerIpPerMinute: options.maxJoinsPerIpPerMinute,
      maxWsMessagesPerSec: options.maxWsMessagesPerSec,
      wsHeartbeatIntervalMs: options.wsHeartbeatIntervalMs,
    }
  );

  const guestCleanupIntervalMs =
    options.guestCleanupIntervalMs ?? GUEST_CLEANUP_INTERVAL_MS;
  let guestCleanupTimer: NodeJS.Timeout | null = null;
  let closePromise: Promise<void> | null = null;

  return {
    server,
    wss: wsGateway.wss,
    wsGateway,
    roomManager,
    storageRepo,
    authService,
    guestProgressService,
    shopService,
    battlePassService,
    talentService,
    rewardService,
    apiRateLimiters,
    listen: async () => {
      await storageRepo.init();
      await authService.init();

      roomManager.startLoop();
      wsGateway.start();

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
        await wsGateway.close();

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
