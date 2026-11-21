import type {
  ClientMessage,
  ErrorMessage,
  MinimapMessage,
  ServerMessage,
  SnapshotMessage,
  WelcomeMessage,
} from '../../shared/protocol.js';
import type { PlayerInput, Role } from '../../shared/types.js';

export interface SocketClientCallbacks {
  onOpen?: () => void;
  onWelcome?: (msg: WelcomeMessage) => void;
  onSnapshot?: (msg: SnapshotMessage) => void;
  onMinimap?: (msg: MinimapMessage) => void;
  onError?: (msg: ErrorMessage) => void;
  onRttUpdate?: (rttMs: number) => void;
  onDisconnect?: () => void;
}

export class SocketClient {
  private ws: WebSocket | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private rttMs = 0;
  private readonly callbacks: SocketClientCallbacks;

  constructor(callbacks: SocketClientCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public connect(url?: string): void {
    if (this.ws) {
      this.disconnect();
    }

    const protocol =
      typeof window !== 'undefined' && window.location.protocol === 'https:'
        ? 'wss:'
        : 'ws:';
    const host =
      typeof window !== 'undefined' ? window.location.host : 'localhost';
    const wsUrl = url ?? `${protocol}//${host}/ws`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this.startPingLoop();
      this.callbacks.onOpen?.();
    });

    ws.addEventListener('message', (event) => {
      if (this.ws !== ws) return;
      try {
        const msg = JSON.parse(String(event.data)) as ServerMessage;
        if (msg.type === 'welcome') {
          this.callbacks.onWelcome?.(msg);
        } else if (msg.type === 'snapshot') {
          this.callbacks.onSnapshot?.(msg);
        } else if (msg.type === 'minimap') {
          this.callbacks.onMinimap?.(msg);
        } else if (msg.type === 'pong') {
          this.rttMs = Math.max(0, Math.round(performance.now() - msg.t));
          this.callbacks.onRttUpdate?.(this.rttMs);
        } else if (msg.type === 'error') {
          this.callbacks.onError?.(msg);
        }
      } catch {
        // Ignore malformed server message
      }
    });

    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopPingLoop();
      this.callbacks.onDisconnect?.();
    });

    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      // Close event handles cleanup & disconnect notification
    });
  }

  public sendJoin(name: string, role: Role, guestToken?: string): void {
    this.send({ type: 'join', name, role, ...(guestToken ? { guestToken } : {}) });
  }

  public sendInput(input: PlayerInput): void {
    this.send({ type: 'input', ...input });
  }

  public sendChoosePerk(perkId: string): void {
    this.send({ type: 'choose_perk', perkId });
  }

  public getRttMs(): number {
    return this.rttMs;
  }

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public isConnecting(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.CONNECTING;
  }

  public disconnect(): void {
    this.stopPingLoop();
    const prevWs = this.ws;
    this.ws = null;
    if (prevWs) {
      prevWs.close();
    }
  }

  private send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = globalThis.setInterval(() => {
      this.send({ type: 'ping', t: performance.now() });
    }, 2000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      globalThis.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
