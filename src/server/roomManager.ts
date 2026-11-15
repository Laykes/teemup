import {
  BOT_CONFIG,
  MAX_PLAYERS_PER_ROOM,
  MAX_TICK_WARN_MS,
  TICK_DT,
} from '../shared/config.js';
import type { MinimapMessage, SnapshotMessage } from '../shared/protocol.js';
import type { Role } from '../shared/types.js';
import type { OnRewardPlayersBatchCallback } from './boss/types.js';
import type { ServerPlayer } from './entities.js';
import { GameWorld } from './gameWorld.js';

export type SnapshotSender = (
  roomId: string,
  playerId: string,
  snapshot: SnapshotMessage
) => void;

export type MinimapSender = (
  roomId: string,
  playerId: string,
  minimap: MinimapMessage
) => void;

export interface RoomManagerOptions {
  onRewardPlayersBatch?: OnRewardPlayersBatchCallback;
  consumePlayerRunBoosts?: (userId: string) => string[];
  resolvePlayerCosmetics?: (
    userId: string
  ) => { equippedSkin: string; equippedTrail: string } | null;
}

export class RoomManager {
  private readonly rooms = new Map<string, GameWorld>();
  private nextRoomNumber = 1;
  private loopTimer: NodeJS.Timeout | null = null;
  private lastHrTime = 0;
  private accumulator = 0;
  private readonly onSnapshot?: SnapshotSender;
  private readonly onMinimap?: MinimapSender;
  private readonly onRewardPlayersBatch?: OnRewardPlayersBatchCallback;
  private readonly consumePlayerRunBoosts?: (userId: string) => string[];
  private readonly resolvePlayerCosmetics?: (
    userId: string
  ) => { equippedSkin: string; equippedTrail: string } | null;

  constructor(
    onSnapshot?: SnapshotSender,
    onMinimap?: MinimapSender,
    options?: RoomManagerOptions
  ) {
    this.onSnapshot = onSnapshot;
    this.onMinimap = onMinimap;
    this.onRewardPlayersBatch = options?.onRewardPlayersBatch;
    this.consumePlayerRunBoosts = options?.consumePlayerRunBoosts;
    this.resolvePlayerCosmetics = options?.resolvePlayerCosmetics;
  }

  public getOrCreateAvailableRoom(): GameWorld {
    for (const room of this.rooms.values()) {
      if (room.getHumanPlayerCount() < MAX_PLAYERS_PER_ROOM) {
        return room;
      }
    }

    const roomId = `arena-${this.nextRoomNumber++}`;
    const room = new GameWorld({
      roomId,
      onRewardPlayersBatch: this.onRewardPlayersBatch,
      consumePlayerRunBoosts: this.consumePlayerRunBoosts,
      resolvePlayerCosmetics: this.resolvePlayerCosmetics,
      onSnapshot: (playerId, snapshot) => {
        this.onSnapshot?.(roomId, playerId, snapshot);
      },
      onMinimap: (playerId, minimap) => {
        this.onMinimap?.(roomId, playerId, minimap);
      },
    });
    this.rooms.set(roomId, room);
    return room;
  }

  public joinPlayer(params: {
    id?: string;
    name: string;
    role: Role;
    userId?: string;
    guestTokenHash?: string;
    equippedSkin?: string;
    equippedTrail?: string;
    activeRunBoosts?: string[];
  }): { room: GameWorld; player: ServerPlayer } {
    const room = this.getOrCreateAvailableRoom();
    const player = room.addPlayer({
      id: params.id,
      name: params.name,
      role: params.role,
      isBot: false,
      userId: params.userId,
      guestTokenHash: params.guestTokenHash,
      equippedSkin: params.equippedSkin,
      equippedTrail: params.equippedTrail,
      activeRunBoosts: params.activeRunBoosts,
    });
    return { room, player };
  }

  public get roomCount(): number {
    return this.rooms.size;
  }

  public getRoom(roomId: string): GameWorld | undefined {
    return this.rooms.get(roomId);
  }

  public updatePlayerCosmetics(
    userId: string,
    equippedSkin: string,
    equippedTrail: string
  ): void {
    for (const room of this.rooms.values()) {
      for (const player of room.players.values()) {
        if (player.userId === userId) {
          player.equippedSkin = equippedSkin;
          player.equippedTrail = equippedTrail;
        }
      }
    }
  }

  public removePlayer(roomId: string, playerId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    room.removePlayer(playerId);
    if (room.getHumanPlayerCount() === 0 && this.rooms.size > 1) {
      this.rooms.delete(roomId);
    }
  }

  public startLoop(): void {
    if (this.loopTimer) return;
    this.lastHrTime = performance.now();
    this.accumulator = 0;

    // Poll at ~5ms intervals and advance fixed 40ms steps via accumulator
    this.loopTimer = setInterval(() => {
      const now = performance.now();
      let frameDeltaSec = (now - this.lastHrTime) / 1000;
      this.lastHrTime = now;

      // Cap spiral of death on extreme OS pause
      if (frameDeltaSec > 0.25) {
        frameDeltaSec = 0.25;
      }

      this.accumulator += frameDeltaSec;

      while (this.accumulator >= TICK_DT) {
        this.accumulator -= TICK_DT;
        const tickStart = performance.now();
        for (const room of this.rooms.values()) {
          room.step(TICK_DT);
          if (room.lastBotStepMs > BOT_CONFIG.maxTickBudgetMs) {
            console.warn(
              `[RoomManager] Slow Bot-KI tick in ${room.roomId}: ${room.lastBotStepMs.toFixed(2)}ms (> ${BOT_CONFIG.maxTickBudgetMs}ms)`
            );
          }
        }
        const tickElapsedMs = performance.now() - tickStart;
        if (tickElapsedMs > MAX_TICK_WARN_MS) {
          console.warn(
            `[RoomManager] Slow server tick: ${tickElapsedMs.toFixed(2)}ms (> ${MAX_TICK_WARN_MS}ms)`
          );
        }
      }
    }, 4);
  }

  public stopLoop(): void {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
  }
}
