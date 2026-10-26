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
import { RoomManager } from './roomManager.js';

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

interface ClientSession {
  ws: WebSocket;
  playerId: string | null;
  roomId: string | null;
}

export function createGameServer(port: number = SERVER_PORT) {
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
    }
  );

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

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

    // Serve static frontend from dist/client in production
    if (fs.existsSync(clientDistDir)) {
      let safePath = path.normalize(reqUrl.pathname).replace(/^(\.\.(\/|\\|$))+/, '');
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

  const wss = new WebSocketServer({ server });

  wss.on('connection', (ws) => {
    const session: ClientSession = {
      ws,
      playerId: null,
      roomId: null,
    };

    ws.on('message', (data) => {
      const raw = typeof data === 'string' ? data : data.toString('utf-8');
      const msg = parseClientMessage(raw);
      if (!msg) {
        sendMessage(ws, {
          type: 'error',
          code: 'INVALID_MESSAGE',
          message: 'Unbekanntes oder ungültiges Nachrichtenformat.',
        });
        return;
      }

      if (msg.type === 'ping') {
        sendMessage(ws, { type: 'pong', t: msg.t });
        return;
      }

      if (msg.type === 'join') {
        if (session.playerId && session.roomId) {
          sessionsByPlayerKey.delete(`${session.roomId}:${session.playerId}`);
          roomManager.removePlayer(session.roomId, session.playerId);
        }

        const { room, player } = roomManager.joinPlayer({
          name: msg.name,
          role: msg.role,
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
        if (!session.playerId || !session.roomId) return;
        const room = roomManager.rooms.get(session.roomId);
        if (!room) return;
        room.choosePlayerPerk(session.playerId, msg.perkId);
        return;
      }
    });

    ws.on('close', () => {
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
    listen: () =>
      new Promise<void>((resolve) => {
        server.listen(port, () => {
          console.log(`[Server] Listening on http://localhost:${port}`);
          resolve();
        });
      }),
    close: () =>
      new Promise<void>((resolve) => {
        roomManager.stopLoop();
        wss.close(() => {
          server.close(() => resolve());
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
  app.listen();
}
