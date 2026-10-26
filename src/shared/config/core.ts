export const CONFIG_VERSION = '1.0.0';

export const SERVER_PORT = 3001;
export const TICK_RATE = 25;
export const TICK_DT = 1 / TICK_RATE; // 0.04s
export const MAX_TICK_WARN_MS = 40;

export const MAP_RADIUS = 3200;
export const BOSS_CRATER_RADIUS = 700;
export const MIDDLE_RING_RADIUS = 1900;
export const OUTER_RING_RADIUS = 3200;
export const PLAYER_SPAWN_RADIUS = 2400;
export const PLAYER_SPAWN_JITTER = 220;

export const AOI_RADIUS = 1600;
export const SPATIAL_CELL_SIZE = 128;
export const MAX_PLAYERS_PER_ROOM = 30;
export const MAX_PROC_DEPTH = 1;

export const INTERPOLATION_DELAY_MS = 100;
export const MAX_INPUTS_PER_SECOND = TICK_RATE * 2;
export const PLAYER_RESPAWN_SEC = 3.0;

export const MINIMAP_BROADCAST_INTERVAL_TICKS = 5;
