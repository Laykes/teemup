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
import { sanitizePendingDrafts } from './systems/perkSystem.js';
import {
  invalidatePlayerStats,
  RUN_BOOST_HANDLERS,
  syncDerivedPlayerStats,
} from './systems/statPipeline.js';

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
  consumePlayerRunBoosts?: (userId: string) => Promise<string[]>;
  resolvePlayerCosmetics?: (
    userId: string
  ) => Promise<{ equippedSkin: string; equippedTrail: string } | null>;
  resolvePlayerTalents?: (userId: string) => Promise<Record<string, number> | null>;
  onFlushGlobalXp?: (deltas: Array<{ userId: string; globalXp: number }>) => void;
}

export class RoomManager {
  private readonly rooms = new Map<string, GameWorld>();
  private readonly pendingTasks = new Set<Promise<void>>();
  private nextRoomNumber = 1;
  private loopTimer: NodeJS.Timeout | null = null;
  private lastHrTime = 0;
  private accumulator = 0;
  private readonly onSnapshot?: SnapshotSender;
  private readonly onMinimap?: MinimapSender;
  private readonly onRewardPlayersBatch?: OnRewardPlayersBatchCallback;
  private readonly consumePlayerRunBoosts?: (userId: string) => Promise<string[]>;
  private readonly resolvePlayerCosmetics?: (
    userId: string
  ) => Promise<{ equippedSkin: string; equippedTrail: string } | null>;
  private readonly resolvePlayerTalents?: (
    userId: string
  ) => Promise<Record<string, number> | null>;
  private readonly onFlushGlobalXp?: (
    deltas: Array<{ userId: string; globalXp: number }>
  ) => void;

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
    this.resolvePlayerTalents = options?.resolvePlayerTalents;
    this.onFlushGlobalXp = options?.onFlushGlobalXp;
  }

  private scheduleAsyncRunLoadoutRefresh(
    roomId: string,
    player: ServerPlayer,
    expectedRunGeneration: number
  ): void {
    const userId = player.userId;
    if (
      !userId ||
      (!this.resolvePlayerCosmetics &&
        !this.consumePlayerRunBoosts &&
        !this.resolvePlayerTalents)
    ) {
      return;
    }

    const playerId = player.id;
    const task = (async () => {
      try {
        const [cosmetics, boosts, talents] = await Promise.all([
          this.resolvePlayerCosmetics
            ? this.resolvePlayerCosmetics(userId)
            : Promise.resolve(null),
          this.consumePlayerRunBoosts
            ? this.consumePlayerRunBoosts(userId)
            : Promise.resolve([]),
          this.resolvePlayerTalents
            ? this.resolvePlayerTalents(userId)
            : Promise.resolve(null),
        ]);

        const room = this.rooms.get(roomId);
        if (!room || room.runGeneration !== expectedRunGeneration) {
          return;
        }
        const livePlayer = room.players.get(playerId);
        if (!livePlayer || livePlayer.userId !== userId) {
          return;
        }

        if (cosmetics) {
          livePlayer.equippedSkin = cosmetics.equippedSkin;
          livePlayer.equippedTrail = cosmetics.equippedTrail;
        }

        let statsChanged = false;
        if (talents) {
          livePlayer.talentRanks = { ...talents };
          statsChanged = true;
        }

        if (boosts.length > 0) {
          const newlyAdded: string[] = [];
          for (const boostId of boosts) {
            if (!livePlayer.activeRunBoosts.includes(boostId)) {
              livePlayer.activeRunBoosts.push(boostId);
              newlyAdded.push(boostId);
            }
          }
          if (newlyAdded.length > 0) {
            for (const boostId of newlyAdded) {
              RUN_BOOST_HANDLERS[boostId]?.onRunStart?.(livePlayer, () =>
                room.random()
              );
            }
            sanitizePendingDrafts(livePlayer, () => room.random());
            statsChanged = true;
          }
        }

        if (statsChanged) {
          invalidatePlayerStats(livePlayer);
          syncDerivedPlayerStats(livePlayer);
        }
      } catch (err) {
        console.error(
          `[RoomManager] Async run loadout refresh failed for user ${userId} in ${roomId}:`,
          err
        );
      }
    })();

    this.pendingTasks.add(task);
    void task.finally(() => {
      this.pendingTasks.delete(task);
    });
  }

  public async flushPendingTasks(): Promise<void> {
    while (this.pendingTasks.size > 0) {
      await Promise.allSettled(Array.from(this.pendingTasks));
    }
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
      bossRotation: 'RANDOM',
      onRewardPlayersBatch: this.onRewardPlayersBatch,
      onFlushGlobalXp: this.onFlushGlobalXp,
      onPlayerRunReset: (player) => {
        this.scheduleAsyncRunLoadoutRefresh(roomId, player, room.runGeneration);
      },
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
    talentRanks?: Record<string, number>;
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
      talentRanks: params.talentRanks,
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

  public updatePlayerTalents(
    userId: string,
    talentRanks: Record<string, number>
  ): void {
    for (const room of this.rooms.values()) {
      for (const player of room.players.values()) {
        if (player.userId === userId) {
          player.talentRanks = { ...talentRanks };
          invalidatePlayerStats(player);
          syncDerivedPlayerStats(player);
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
          if (room.getHumanPlayerCount() === 0) {
            continue;
          }
          try {
            room.step(TICK_DT);
            if (room.lastBotStepMs > BOT_CONFIG.maxTickBudgetMs) {
              console.warn(
                `[RoomManager] Slow Bot-KI tick in ${room.roomId}: ${room.lastBotStepMs.toFixed(2)}ms (> ${BOT_CONFIG.maxTickBudgetMs}ms)`
              );
            }
          } catch (err) {
            console.error(
              `[RoomManager] Unhandled error stepping room ${room.roomId}:`,
              err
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
