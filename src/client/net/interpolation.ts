import { INTERPOLATION_DELAY_MS, MAP_RADIUS } from '../../shared/config.js';
import type { SnapshotMessage } from '../../shared/protocol.js';
import type {
  EnemyNetState,
  MicroEventNetState,
  PlayerNetState,
  ProjectileNetState,
  WorldBossState,
  WorldEvent,
  XpOrbNetState,
  ZoneNetState,
} from '../../shared/types.js';

interface TimedSnapshot {
  receivedAtMs: number;
  players: Map<string, PlayerNetState>;
  enemies: Map<string, EnemyNetState>;
}

export interface InterpolatedWorldView {
  players: PlayerNetState[];
  enemies: EnemyNetState[];
  projectiles: ProjectileNetState[];
  zones: ZoneNetState[];
  xpOrbs: XpOrbNetState[];
  worldBoss?: WorldBossState | null;
  microEvent?: MicroEventNetState | null;
}

export class EntityInterpolator {
  private buffer: TimedSnapshot[] = [];
  private snapshotPool: TimedSnapshot[] = [];
  private ballisticProjectiles = new Map<string, ProjectileNetState>();
  private nonBallisticProjectiles = new Map<string, ProjectileNetState>();
  private activeZones = new Map<string, ZoneNetState>();
  private activeXpOrbs = new Map<string, XpOrbNetState>();
  private latestWorldBoss: WorldBossState | null = null;
  private latestMicroEvent: MicroEventNetState | null = null;

  // Reusable per-frame view buffers and interpolated entity scratch objects (zero 60 Hz allocs)
  private readonly interpolatedPlayers = new Map<string, PlayerNetState>();
  private readonly interpolatedEnemies = new Map<string, EnemyNetState>();
  private readonly outPlayers: PlayerNetState[] = [];
  private readonly outEnemies: EnemyNetState[] = [];
  private readonly outProjectiles: ProjectileNetState[] = [];
  private readonly outZones: ZoneNetState[] = [];
  private readonly outXpOrbs: XpOrbNetState[] = [];
  private readonly outView: InterpolatedWorldView = {
    players: this.outPlayers,
    enemies: this.outEnemies,
    projectiles: this.outProjectiles,
    zones: this.outZones,
    xpOrbs: this.outXpOrbs,
    worldBoss: null,
    microEvent: null,
  };

  public reset(): void {
    for (let i = 0; i < this.buffer.length; i++) {
      this.recycleTimedSnapshot(this.buffer[i]);
    }
    this.buffer.length = 0;
    this.ballisticProjectiles.clear();
    this.nonBallisticProjectiles.clear();
    this.activeZones.clear();
    this.activeXpOrbs.clear();
    this.interpolatedPlayers.clear();
    this.interpolatedEnemies.clear();
    this.latestWorldBoss = null;
    this.latestMicroEvent = null;
  }

  private recycleTimedSnapshot(entry: TimedSnapshot): void {
    entry.players.clear();
    entry.enemies.clear();
    if (this.snapshotPool.length < 24) {
      this.snapshotPool.push(entry);
    }
  }

  public pushSnapshot(
    snapshot: SnapshotMessage,
    receivedAtMs: number = performance.now()
  ): WorldEvent[] {
    this.latestWorldBoss = snapshot.worldBoss ?? null;
    this.latestMicroEvent = snapshot.microEvent ?? null;

    const timed = this.snapshotPool.pop() ?? {
      receivedAtMs: 0,
      players: new Map<string, PlayerNetState>(),
      enemies: new Map<string, EnemyNetState>(),
    };
    timed.receivedAtMs = receivedAtMs;
    timed.players.clear();
    for (let i = 0; i < snapshot.players.length; i++) {
      const p = snapshot.players[i];
      timed.players.set(p.id, p);
    }

    timed.enemies.clear();
    for (let i = 0; i < snapshot.enemies.length; i++) {
      const e = snapshot.enemies[i];
      timed.enemies.set(e.id, e);
    }

    this.buffer.push(timed);

    while (this.buffer.length > 20) {
      const evicted = this.buffer.shift();
      if (evicted) {
        this.recycleTimedSnapshot(evicted);
      }
    }

    // Prune stale scratch cache entries that are no longer in the latest snapshot
    if (this.interpolatedPlayers.size > timed.players.size + 16) {
      for (const id of this.interpolatedPlayers.keys()) {
        if (!timed.players.has(id)) {
          this.interpolatedPlayers.delete(id);
        }
      }
    }
    if (this.interpolatedEnemies.size > timed.enemies.size + 32) {
      for (const id of this.interpolatedEnemies.keys()) {
        if (!timed.enemies.has(id)) {
          this.interpolatedEnemies.delete(id);
        }
      }
    }

    // Handle projectile spawn/destroy events for local ballistic simulation
    for (let i = 0; i < snapshot.events.length; i++) {
      const ev = snapshot.events[i];
      if (ev.type === 'projectile_spawn') {
        this.ballisticProjectiles.set(ev.id, {
          id: ev.id,
          ownerId: ev.ownerId,
          role: ev.role,
          kind: ev.kind,
          x: ev.x,
          y: ev.y,
          vx: ev.vx,
          vy: ev.vy,
          radius: ev.radius,
          ttl: ev.ttl,
          isBallistic: true,
        });
      } else if (ev.type === 'projectile_destroy') {
        this.ballisticProjectiles.delete(ev.id);
        this.nonBallisticProjectiles.delete(ev.id);
      }
    }

    // Sync non-ballistic or newly entered AOI projectiles from snapshot
    this.nonBallisticProjectiles.clear();
    for (let i = 0; i < snapshot.projectiles.length; i++) {
      const proj = snapshot.projectiles[i];
      if (proj.isBallistic) {
        if (!this.ballisticProjectiles.has(proj.id)) {
          this.ballisticProjectiles.set(proj.id, { ...proj });
        }
      } else {
        this.nonBallisticProjectiles.set(proj.id, proj);
      }
    }

    // Sync active AoE zones (copy because stepClientEntities decrements zone.remaining)
    this.activeZones.clear();
    for (let i = 0; i < snapshot.zones.length; i++) {
      const z = snapshot.zones[i];
      this.activeZones.set(z.id, { ...z });
    }

    // Sync active XP orbs (read-only on client)
    this.activeXpOrbs.clear();
    if (snapshot.xpOrbs) {
      for (let i = 0; i < snapshot.xpOrbs.length; i++) {
        const orb = snapshot.xpOrbs[i];
        this.activeXpOrbs.set(orb.id, orb);
      }
    }

    return snapshot.events;
  }

  public stepClientEntities(dt: number): void {
    const mapRadiusSq = MAP_RADIUS * MAP_RADIUS;
    for (const [id, proj] of this.ballisticProjectiles.entries()) {
      proj.x += proj.vx * dt;
      proj.y += proj.vy * dt;
      proj.ttl -= dt;
      const outOfBounds = proj.x * proj.x + proj.y * proj.y > mapRadiusSq;
      if (proj.ttl <= 0 || outOfBounds) {
        this.ballisticProjectiles.delete(id);
      }
    }

    for (const [id, zone] of this.activeZones.entries()) {
      zone.remaining = Math.max(0, zone.remaining - dt);
      if (zone.remaining <= 0) {
        this.activeZones.delete(id);
      }
    }
  }

  public getInterpolatedView(
    nowMs: number = performance.now()
  ): InterpolatedWorldView {
    const renderTimeMs = nowMs - INTERPOLATION_DELAY_MS;

    this.outProjectiles.length = 0;
    for (const proj of this.ballisticProjectiles.values()) {
      this.outProjectiles.push(proj);
    }
    for (const proj of this.nonBallisticProjectiles.values()) {
      this.outProjectiles.push(proj);
    }

    this.outZones.length = 0;
    for (const z of this.activeZones.values()) {
      this.outZones.push(z);
    }

    this.outXpOrbs.length = 0;
    for (const orb of this.activeXpOrbs.values()) {
      this.outXpOrbs.push(orb);
    }

    this.outPlayers.length = 0;
    this.outEnemies.length = 0;
    this.outView.worldBoss = this.latestWorldBoss;
    this.outView.microEvent = this.latestMicroEvent;

    if (this.buffer.length === 0) {
      return this.outView;
    }

    if (
      this.buffer.length === 1 ||
      renderTimeMs <= this.buffer[0].receivedAtMs
    ) {
      const snap = this.buffer[0];
      for (const p of snap.players.values()) this.outPlayers.push(p);
      for (const e of snap.enemies.values()) this.outEnemies.push(e);
      return this.outView;
    }

    const latest = this.buffer[this.buffer.length - 1];
    if (renderTimeMs >= latest.receivedAtMs) {
      for (const p of latest.players.values()) this.outPlayers.push(p);
      for (const e of latest.enemies.values()) this.outEnemies.push(e);
      return this.outView;
    }

    let s0 = this.buffer[0];
    let s1 = this.buffer[1];
    for (let i = 0; i < this.buffer.length - 1; i++) {
      if (
        this.buffer[i].receivedAtMs <= renderTimeMs &&
        renderTimeMs <= this.buffer[i + 1].receivedAtMs
      ) {
        s0 = this.buffer[i];
        s1 = this.buffer[i + 1];
        break;
      }
    }

    const span = Math.max(1, s1.receivedAtMs - s0.receivedAtMs);
    const t = Math.max(0, Math.min(1, (renderTimeMs - s0.receivedAtMs) / span));

    for (const [id, p1] of s1.players.entries()) {
      const p0 = s0.players.get(id);
      if (!p0) {
        this.outPlayers.push(p1);
      } else {
        let scratch = this.interpolatedPlayers.get(id);
        if (!scratch) {
          scratch = { ...p1 };
          this.interpolatedPlayers.set(id, scratch);
        } else {
          Object.assign(scratch, p1);
        }
        scratch.x = p0.x + (p1.x - p0.x) * t;
        scratch.y = p0.y + (p1.y - p0.y) * t;
        scratch.vx = p0.vx + (p1.vx - p0.vx) * t;
        scratch.vy = p0.vy + (p1.vy - p0.vy) * t;
        scratch.aimX = p0.aimX + (p1.aimX - p0.aimX) * t;
        scratch.aimY = p0.aimY + (p1.aimY - p0.aimY) * t;
        this.outPlayers.push(scratch);
      }
    }

    for (const [id, e1] of s1.enemies.entries()) {
      const e0 = s0.enemies.get(id);
      if (!e0) {
        this.outEnemies.push(e1);
      } else {
        let scratch = this.interpolatedEnemies.get(id);
        if (!scratch) {
          scratch = { ...e1 };
          this.interpolatedEnemies.set(id, scratch);
        } else {
          Object.assign(scratch, e1);
        }
        scratch.x = e0.x + (e1.x - e0.x) * t;
        scratch.y = e0.y + (e1.y - e0.y) * t;
        scratch.vx = e0.vx + (e1.vx - e0.vx) * t;
        scratch.vy = e0.vy + (e1.vy - e0.vy) * t;
        this.outEnemies.push(scratch);
      }
    }

    return this.outView;
  }
}
