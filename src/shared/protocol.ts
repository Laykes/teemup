import type {
  EnemyNetState,
  EnemyTier,
  LeaderboardEntry,
  MicroEventKind,
  MicroEventNetState,
  MicroEventPhase,
  PlayerInput,
  PlayerNetState,
  ProjectileNetState,
  Role,
  WorldBossState,
  WorldEvent,
  XpOrbNetState,
  ZoneNetState,
} from './types.js';

export interface JoinMessage {
  type: 'join';
  name: string;
  role: Role;
  guestToken?: string;
}

export interface InputMessage extends PlayerInput {
  type: 'input';
}

export interface PingMessage {
  type: 'ping';
  t: number;
}

export interface ChoosePerkMessage {
  type: 'choose_perk';
  perkId: string;
}

export type ClientMessage =
  | JoinMessage
  | InputMessage
  | PingMessage
  | ChoosePerkMessage;

export interface WelcomeMessage {
  type: 'welcome';
  playerId: string;
  roomId: string;
  tickRate: number;
  configVersion: string;
  guestToken?: string;
}

export interface SnapshotMessage {
  type: 'snapshot';
  tick: number;
  serverTime: number;
  ackSeq: number;
  self: PlayerNetState;
  players: PlayerNetState[];
  enemies: EnemyNetState[];
  projectiles: ProjectileNetState[];
  zones: ZoneNetState[];
  xpOrbs: XpOrbNetState[];
  events: WorldEvent[];
  worldBoss?: WorldBossState;
  microEvent?: MicroEventNetState | null;
}

export interface MinimapPlayerEntry {
  id: string;
  x: number;
  y: number;
  role: Role;
}

export interface MinimapEnemyEntry {
  id: string;
  x: number;
  y: number;
  tier: EnemyTier;
}

export interface MinimapMicroEventEntry {
  id: string;
  kind: MicroEventKind;
  phase: MicroEventPhase;
  x: number;
  y: number;
  radius: number;
}

export interface MinimapMessage {
  type: 'minimap';
  players: MinimapPlayerEntry[];
  largeEnemies: MinimapEnemyEntry[];
  microEvent?: MinimapMicroEventEntry | null;
  leaderboard?: LeaderboardEntry[];
}

export interface PongMessage {
  type: 'pong';
  t: number;
}

export interface ErrorMessage {
  type: 'error';
  code: string;
  message: string;
}

export type ServerMessage =
  | WelcomeMessage
  | SnapshotMessage
  | MinimapMessage
  | PongMessage
  | ErrorMessage;

export function isValidRole(value: unknown): value is Role {
  return value === 'DD' || value === 'HEAL' || value === 'TANK';
}

export function sanitizePlayerName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Runner';
  const cleaned = raw.replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 16);
  return cleaned.length > 0 ? cleaned : 'Runner';
}

export function validatePlayerInput(
  raw: unknown,
  lastSeq = -1
): PlayerInput | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;

  const seq = obj.seq;
  const moveX = obj.moveX;
  const moveY = obj.moveY;
  const aimX = obj.aimX;
  const aimY = obj.aimY;

  if (
    typeof seq !== 'number' ||
    !Number.isInteger(seq) ||
    !Number.isFinite(seq) ||
    seq <= lastSeq
  ) {
    return null;
  }

  if (
    typeof moveX !== 'number' ||
    !Number.isFinite(moveX) ||
    typeof moveY !== 'number' ||
    !Number.isFinite(moveY) ||
    typeof aimX !== 'number' ||
    !Number.isFinite(aimX) ||
    typeof aimY !== 'number' ||
    !Number.isFinite(aimY)
  ) {
    return null;
  }

  let clampedMoveX = moveX;
  let clampedMoveY = moveY;
  const moveLen = Math.hypot(clampedMoveX, clampedMoveY);
  if (moveLen > 1) {
    clampedMoveX /= moveLen;
    clampedMoveY /= moveLen;
  }

  let normAimX = aimX;
  let normAimY = aimY;
  const aimLen = Math.hypot(normAimX, normAimY);
  if (aimLen > 1e-6) {
    normAimX /= aimLen;
    normAimY /= aimLen;
  } else {
    normAimX = 1;
    normAimY = 0;
  }

  return {
    seq,
    moveX: clampedMoveX,
    moveY: clampedMoveY,
    aimX: normAimX,
    aimY: normAimY,
    ability1: Boolean(obj.ability1),
    ability2: Boolean(obj.ability2),
  };
}

export function parseClientMessage(raw: string): ClientMessage | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed !== 'object' || parsed === null) return null;

    switch (parsed.type) {
      case 'join': {
        if (!isValidRole(parsed.role)) return null;
        const guestToken =
          typeof parsed.guestToken === 'string' &&
          parsed.guestToken.trim().length > 0
            ? parsed.guestToken.trim()
            : undefined;
        return {
          type: 'join',
          name: sanitizePlayerName(parsed.name),
          role: parsed.role,
          ...(guestToken ? { guestToken } : {}),
        };
      }
      case 'input': {
        const valid = validatePlayerInput(parsed, -1);
        if (!valid) return null;
        return {
          type: 'input',
          ...valid,
        };
      }
      case 'ping': {
        if (typeof parsed.t !== 'number' || !Number.isFinite(parsed.t)) {
          return null;
        }
        return { type: 'ping', t: parsed.t };
      }
      case 'choose_perk': {
        if (typeof parsed.perkId !== 'string' || parsed.perkId.length === 0) {
          return null;
        }
        return { type: 'choose_perk', perkId: parsed.perkId };
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}
