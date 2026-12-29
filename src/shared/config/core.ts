export const CONFIG_VERSION = '1.0.0';

// ==========================================
// Simulation & Server Tick Settings
// ==========================================
/** Default server listening port. */
export const SERVER_PORT = 3001;
/** Server physics simulation tick rate in Hertz (ticks per second). */
export const TICK_RATE = 25;
/** Delta time per simulation tick in seconds (1 / TICK_RATE = 0.04s). */
export const TICK_DT = 1 / TICK_RATE; // 0.04s
/** Threshold in ms beyond which tick execution time logs a warning. */
export const MAX_TICK_WARN_MS = 40;

// ==========================================
// Arena Ring Radii & Spawning Settings
// ==========================================
/** Total map boundary radius in world units. */
export const MAP_RADIUS = 3200;
/** Inner boss crater boundary radius. */
export const BOSS_CRATER_RADIUS = 700;
/** Middle ring boundary radius separating inner and outer combat zones. */
export const MIDDLE_RING_RADIUS = 1900;
/** Outer boundary ring radius. */
export const OUTER_RING_RADIUS = 3200;
/** Base distance from map center where new players spawn. */
export const PLAYER_SPAWN_RADIUS = 2400;
/** Maximum random positional jitter applied when spawning players. */
export const PLAYER_SPAWN_JITTER = 220;

// ==========================================
// Networking, AOI & Spatial Partitioning
// ==========================================
/** Area of Interest (AOI) radius for entity visibility and replication. */
export const AOI_RADIUS = 1600;
/** Grid cell size in world units for spatial hash partitioning. */
export const SPATIAL_CELL_SIZE = 128;
/** Maximum concurrent players allowed in a single room instance. */
export const MAX_PLAYERS_PER_ROOM = 30;
/** Maximum procedural generation or processing recursion depth. */
export const MAX_PROC_DEPTH = 1;

// ==========================================
// Client Prediction, Respawn & Minimap Timing
// ==========================================
/** Client-side entity interpolation buffer delay in milliseconds. */
export const INTERPOLATION_DELAY_MS = 100;
/** Rate limit on incoming client input packets per second. */
export const MAX_INPUTS_PER_SECOND = TICK_RATE * 2;
/** Delay in seconds before a defeated player can respawn. */
export const PLAYER_RESPAWN_SEC = 3.0;
/** Interval in ticks between server-wide minimap state broadcasts. */
export const MINIMAP_BROADCAST_INTERVAL_TICKS = 5;
