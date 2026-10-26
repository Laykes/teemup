import type {
  ClientMessage,
  MinimapMessage,
  ServerMessage,
  SnapshotMessage,
  WelcomeMessage,
} from '../../shared/protocol.js';
import type { PlayerInput, Role } from '../../shared/types.js';

export interface SocketClientCallbacks {
  onWelcome?: (msg: WelcomeMessage) => void;
  onSnapshot?: (msg: SnapshotMessage) => void;
  onMinimap?: (msg: MinimapMessage) => void;
  onRttUpdate?: (rttMs: number) => void;
  onDisconnect?: () => void;
}

export class SocketClient {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  private rttMs = 0;
  private readonly callbacks: SocketClientCallbacks;

  constructor(callbacks: SocketClientCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public connect(url?: string): void {
    if (this.ws) {
      this.disconnect();
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = url ?? `${protocol}//${window.location.host}/ws`;
    this.ws = new WebSocket(wsUrl);

    this.ws.addEventListener('open', () => {
      this.startPingLoop();
    });

    this.ws.addEventListener('message', (event) => {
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
        }
      } catch {
        // Ignore malformed server message
      }
    });

    this.ws.addEventListener('close', () => {
      this.stopPingLoop();
      this.callbacks.onDisconnect?.();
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

  public disconnect(): void {
    this.stopPingLoop();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  private send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      this.send({ type: 'ping', t: performance.now() });
    }, 2000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
