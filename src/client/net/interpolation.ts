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
  private ballisticProjectiles = new Map<string, ProjectileNetState>();
  private nonBallisticProjectiles = new Map<string, ProjectileNetState>();
  private activeZones = new Map<string, ZoneNetState>();
  private activeXpOrbs = new Map<string, XpOrbNetState>();
  private latestWorldBoss: WorldBossState | null = null;
  private latestMicroEvent: MicroEventNetState | null = null;

  public reset(): void {
    this.buffer = [];
    this.ballisticProjectiles.clear();
    this.nonBallisticProjectiles.clear();
    this.activeZones.clear();
    this.activeXpOrbs.clear();
    this.latestWorldBoss = null;
    this.latestMicroEvent = null;
  }

  public pushSnapshot(
    snapshot: SnapshotMessage,
    receivedAtMs: number = performance.now()
  ): WorldEvent[] {
    this.latestWorldBoss = snapshot.worldBoss ?? null;
    this.latestMicroEvent = snapshot.microEvent ?? null;
    const playerMap = new Map<string, PlayerNetState>();
    for (const p of snapshot.players) {
      playerMap.set(p.id, p);
    }

    const enemyMap = new Map<string, EnemyNetState>();
    for (const e of snapshot.enemies) {
      enemyMap.set(e.id, e);
    }

    this.buffer.push({
      receivedAtMs,
      players: playerMap,
      enemies: enemyMap,
    });

    while (this.buffer.length > 20) {
      this.buffer.shift();
    }

    // Handle projectile spawn/destroy events for local ballistic simulation
    for (const ev of snapshot.events) {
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
    for (const proj of snapshot.projectiles) {
      if (proj.isBallistic) {
        if (!this.ballisticProjectiles.has(proj.id)) {
          this.ballisticProjectiles.set(proj.id, { ...proj });
        }
      } else {
        this.nonBallisticProjectiles.set(proj.id, { ...proj });
      }
    }

    // Sync active AoE zones
    this.activeZones.clear();
    for (const z of snapshot.zones) {
      this.activeZones.set(z.id, { ...z });
    }

    // Sync active XP orbs
    this.activeXpOrbs.clear();
    if (snapshot.xpOrbs) {
      for (const orb of snapshot.xpOrbs) {
        this.activeXpOrbs.set(orb.id, { ...orb });
      }
    }

    return snapshot.events;
  }

  public stepClientEntities(dt: number): void {
    for (const [id, proj] of this.ballisticProjectiles.entries()) {
      proj.x += proj.vx * dt;
      proj.y += proj.vy * dt;
      proj.ttl -= dt;
      const outOfBounds = proj.x * proj.x + proj.y * proj.y > MAP_RADIUS * MAP_RADIUS;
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

    const projectiles: ProjectileNetState[] = [
      ...this.ballisticProjectiles.values(),
      ...this.nonBallisticProjectiles.values(),
    ];
    const zones: ZoneNetState[] = [...this.activeZones.values()];
    const xpOrbs: XpOrbNetState[] = [...this.activeXpOrbs.values()];

    if (this.buffer.length === 0) {
      return {
        players: [],
        enemies: [],
        projectiles,
        zones,
        xpOrbs,
        worldBoss: this.latestWorldBoss,
        microEvent: this.latestMicroEvent,
      };
    }

    if (
      this.buffer.length === 1 ||
      renderTimeMs <= this.buffer[0].receivedAtMs
    ) {
      const snap = this.buffer[0];
      return {
        players: [...snap.players.values()],
        enemies: [...snap.enemies.values()],
        projectiles,
        zones,
        xpOrbs,
        worldBoss: this.latestWorldBoss,
        microEvent: this.latestMicroEvent,
      };
    }

    const latest = this.buffer[this.buffer.length - 1];
    if (renderTimeMs >= latest.receivedAtMs) {
      return {
        players: [...latest.players.values()],
        enemies: [...latest.enemies.values()],
        projectiles,
        zones,
        xpOrbs,
        worldBoss: this.latestWorldBoss,
        microEvent: this.latestMicroEvent,
      };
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

    const players: PlayerNetState[] = [];
    for (const [id, p1] of s1.players.entries()) {
      const p0 = s0.players.get(id);
      if (!p0) {
        players.push(p1);
      } else {
        players.push({
          ...p1,
          x: p0.x + (p1.x - p0.x) * t,
          y: p0.y + (p1.y - p0.y) * t,
          vx: p0.vx + (p1.vx - p0.vx) * t,
          vy: p0.vy + (p1.vy - p0.vy) * t,
          aimX: p0.aimX + (p1.aimX - p0.aimX) * t,
          aimY: p0.aimY + (p1.aimY - p0.aimY) * t,
        });
      }
    }

    const enemies: EnemyNetState[] = [];
    for (const [id, e1] of s1.enemies.entries()) {
      const e0 = s0.enemies.get(id);
      if (!e0) {
        enemies.push(e1);
      } else {
        enemies.push({
          ...e1,
          x: e0.x + (e1.x - e0.x) * t,
          y: e0.y + (e1.y - e0.y) * t,
          vx: e0.vx + (e1.vx - e0.vx) * t,
          vy: e0.vy + (e1.vy - e0.vy) * t,
        });
      }
    }

    return {
      players,
      enemies,
      projectiles,
      zones,
      xpOrbs,
      worldBoss: this.latestWorldBoss,
      microEvent: this.latestMicroEvent,
    };
  }
}
