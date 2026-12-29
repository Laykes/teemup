import { describe, expect, it, vi } from 'vitest';
import {
  ENEMY_VISUAL_RENDERERS,
  EntityRenderer,
  PLAYER_SKIN_RENDERERS,
  PROJECTILE_VISUAL_RENDERERS,
} from '../src/client/render/entityRenderer.js';
import { eventToFxSpecs, PERK_FX_MAPPERS } from '../src/client/render/eventFx.js';
import { FxRenderer, PLAYER_TRAIL_EMITTERS } from '../src/client/render/fxRenderer.js';
import {
  ZONE_COLOR_PALETTE,
  ZONE_VISUAL_RENDERERS,
} from '../src/client/render/zoneVisuals.js';
import { heavyCrushAttack } from '../src/server/boss/attacks/heavyCrush.js';
import { voidPulseAttack } from '../src/server/boss/attacks/voidPulse.js';
import { spawnWorldBoss } from '../src/server/boss/spawn.js';
import { GameWorld } from '../src/server/gameWorld.js';
import { buildSnapshotForPlayer } from '../src/server/systems/snapshotBuilder.js';
import {
  BOSS_CONFIG,
  ENEMY_ARCHETYPE_IDS,
  ENEMY_ARCHETYPES,
  GENERIC_PERK_COLOR,
  getRoleColor,
  ROLE_CONFIGS,
  TICK_DT,
} from '../src/shared/config.js';
import {
  COSMETIC_ITEMS,
  PLAYER_SKIN_IDS,
  PLAYER_TRAIL_IDS,
} from '../src/shared/cosmetics.js';
import type {
  EnemyNetState,
  PerkFxKind,
  PlayerNetState,
  ProjectileNetState,
  WorldEvent,
  ZoneKind,
  ZoneNetState,
} from '../src/shared/types.js';

function createMockCanvasContext(): {
  ctx: CanvasRenderingContext2D;
  saveCount: () => number;
  restoreCount: () => number;
  lineToCount: () => number;
  usedColors: () => string[];
} {
  let saves = 0;
  let restores = 0;
  let lineTos = 0;
  let currentFill = '';
  let currentStroke = '';
  const colors: string[] = [];

  const gradStub = {
    addColorStop: (_offset: number, color: string) => {
      colors.push(color.toLowerCase());
    },
  };

  const ctx = {
    save: () => {
      saves++;
    },
    restore: () => {
      restores++;
    },
    translate: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: () => {
      lineTos++;
    },
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    setLineDash: vi.fn(),
    createRadialGradient: () => gradStub,
    get fillStyle() {
      return currentFill;
    },
    set fillStyle(value: string) {
      currentFill = value;
      if (typeof value === 'string') {
        colors.push(value.toLowerCase());
      }
    },
    get strokeStyle() {
      return currentStroke;
    },
    set strokeStyle(value: string) {
      currentStroke = value;
      if (typeof value === 'string') {
        colors.push(value.toLowerCase());
      }
    },
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0,
    font: '',
    textAlign: 'left',
  } as unknown as CanvasRenderingContext2D;

  return {
    ctx,
    saveCount: () => saves,
    restoreCount: () => restores,
    lineToCount: () => lineTos,
    usedColors: () => colors,
  };
}

describe('Visual FX Metadata & Renderer Smoke Tests', () => {
  it('attaches ZoneVariant on boss & enemy hazard zones and serializes them in snapshots', () => {
    const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
    const tank = world.addPlayer({
      name: 'Tank',
      role: 'TANK',
      x: 50,
      y: 0,
    });
    const boss = spawnWorldBoss(world);
    boss.threatTable.set(tank.id, 100);

    heavyCrushAttack.telegraph(world, boss);
    voidPulseAttack.telegraph(world, boss);

    const bruiser = world.spawnEnemy('BRUISER', { x: 120, y: 0 });
    bruiser.nextSpecialAt = 0;
    const spitter = world.spawnEnemy('SPITTER', { x: -120, y: 0 });
    spitter.nextSpecialAt = 0;

    world.step(TICK_DT);

    const snap = buildSnapshotForPlayer(world, tank);
    const variants = snap.zones
      .filter((z) => z.kind === 'HAZARD_ZONE')
      .map((z) => z.variant);

    expect(variants).toContain('BOSS_HEAVY_CRUSH');
    expect(variants).toContain('BOSS_VOID_PULSE');
    expect(variants).toContain('ENEMY_CLEAVE');
    expect(variants).toContain('ENEMY_HAZARD');
  });

  it('emits zone_detonate once for DD mines, enemy hazards, Heavy Crush, and Void Pulse, and includes projectile kind on destroy', () => {
    const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
    const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
    const enemy = world.spawnEnemy('BRUISER', { x: 200, y: 0 });
    const boss = spawnWorldBoss(world);
    boss.threatTable.set(dd.id, 100);

    const proj = world.spawnProjectile({
      ownerId: dd.id,
      role: 'DD',
      kind: 'DD_PLASMA',
      x: 10,
      y: 0,
      vx: 500,
      vy: 0,
      radius: 7,
      ttl: 1,
      isBallistic: true,
      damage: 20,
      heal: 0,
      selfHeal: 0,
      markMagnitude: 0,
      markDuration: 0,
    });
    world.destroyProjectile(proj.id);

    const destroyEv = world.events.find((e) => e.type === 'projectile_destroy');
    expect(destroyEv).toMatchObject({
      type: 'projectile_destroy',
      id: proj.id,
      kind: 'DD_PLASMA',
    });

    world.events = [];

    // Boss telegraphs (damage=0) should NOT double-emit zone_detonate when zone expires; execute emits once
    heavyCrushAttack.telegraph(world, boss);
    voidPulseAttack.telegraph(world, boss);
    world.time += 2.0;
    world.step(TICK_DT);

    const zeroDamageDetonations = world.lastTickEvents.filter(
      (e) => e.type === 'zone_detonate'
    );
    expect(zeroDamageDetonations).toHaveLength(0);

    heavyCrushAttack.execute(world, boss);
    voidPulseAttack.execute(world, boss);
    const bossDetonations = world.events.filter(
      (e) => e.type === 'zone_detonate'
    );
    expect(bossDetonations).toHaveLength(2);
    expect(bossDetonations.map((e) => e.variant)).toEqual([
      'BOSS_HEAVY_CRUSH',
      'BOSS_VOID_PULSE',
    ]);

    // Enemy hazard + DD Shadow mine emit zone_detonate when resolveZones fires
    world.events = [];
    world.spawnZone({
      ownerId: enemy.id,
      kind: 'HAZARD_ZONE',
      variant: 'ENEMY_CLEAVE',
      x: 200,
      y: 0,
      radius: 95,
      duration: 0.1,
      damage: 25,
      triggered: false,
    });
    world.spawnZone({
      ownerId: dd.id,
      kind: 'DD_SHADOW_MINE',
      x: 0,
      y: 0,
      radius: 120,
      duration: 0.1,
      damage: 60,
      triggered: false,
    });
    world.time += 0.2;
    world.step(TICK_DT);

    const detonations = world.lastTickEvents.filter(
      (e) => e.type === 'zone_detonate'
    );
    expect(detonations).toHaveLength(2);
    expect(detonations.some((e) => e.kind === 'DD_SHADOW_MINE')).toBe(true);
    expect(detonations.some((e) => e.variant === 'ENEMY_CLEAVE')).toBe(true);
  });

  it('renders individualized projectiles, status auras, ground zones, and overlay FX without canvas state imbalance', () => {
    const mock = createMockCanvasContext();
    const entityRenderer = new EntityRenderer();
    const fxRenderer = new FxRenderer();

    const self: PlayerNetState = {
      id: 'p_dd',
      name: 'Nova',
      role: 'DD',
      x: 0,
      y: 0,
      vx: 300,
      vy: 0,
      aimX: 1,
      aimY: 0,
      hp: 90,
      maxHp: 110,
      shield: 40,
      radius: 22,
      speed: 290,
      dashVx: 880,
      dashVy: 0,
      dashUntil: 1,
      cd1Remaining: 0,
      cd1Total: 0.18,
      cd2Remaining: 1.2,
      cd2Total: 2.2,
      effects: [
        { type: 'OVERCHARGE', stacks: 1, remaining: 2 },
        { type: 'HASTE', stacks: 1, remaining: 2 },
        { type: 'CDR', stacks: 1, remaining: 2 },
      ],
      isBot: false,
      dead: false,
      respawnRemaining: 0,
      level: 5,
      xp: 120,
      xpToNext: 200,
      crowns: 2,
      bossContribution: 500,
      sessionBossTokensEarned: 0,
      sessionSeasonXpEarned: 0,
      activePerks: { tank_bloodlust: 1 },
      perkHistory: [],
      pendingDrafts: [],
      tetherTargetId: 'p_heal',
      equippedSkin: 'plasma_vortex',
      equippedTrail: 'ember_sparks',
    };

    const healAlly: PlayerNetState = {
      ...self,
      id: 'p_heal',
      name: 'Mercy',
      role: 'HEAL',
      x: 120,
      y: 40,
      tetherTargetId: undefined,
      equippedTrail: 'cosmic_dust',
      effects: [{ type: 'SLOW', stacks: 1, remaining: 1 }],
    };

    const enemies: EnemyNetState[] = [
      {
        id: 'e_spitter',
        tier: 'MEDIUM',
        archetypeId: 'SPITTER',
        name: 'Spitter',
        x: 180,
        y: -50,
        vx: 100,
        vy: 0,
        hp: 200,
        maxHp: 380,
        radius: 23,
        targetPlayerId: 'p_dd',
        tauntedUntil: 2,
        castProgress: 0.6,
        effects: [
          { type: 'STUN', stacks: 1, remaining: 0.5 },
          { type: 'MARK', stacks: 1, remaining: 2.0 },
          { type: 'TAUNT', stacks: 1, remaining: 2.5 },
        ],
      },
      {
        id: 'e_bruiser',
        tier: 'MEDIUM',
        archetypeId: 'BRUISER',
        name: 'Bruiser',
        x: -160,
        y: 80,
        vx: -80,
        vy: 0,
        hp: 400,
        maxHp: 520,
        radius: 26,
        targetPlayerId: null,
        tauntedUntil: 0,
        castProgress: 0,
        effects: [{ type: 'SLOW', stacks: 1, remaining: 1.5 }],
      },
    ];

    const projectiles: ProjectileNetState[] = [
      {
        id: 'pr1',
        ownerId: 'p_dd',
        role: 'DD',
        kind: 'DD_PLASMA',
        x: 60,
        y: 0,
        vx: 900,
        vy: 0,
        radius: 7,
        ttl: 0.8,
        isBallistic: true,
      },
      {
        id: 'pr2',
        ownerId: 'p_heal',
        role: 'HEAL',
        kind: 'HEAL_BOLT',
        x: 90,
        y: 30,
        vx: 800,
        vy: -100,
        radius: 9,
        ttl: 0.8,
        isBallistic: true,
      },
    ];

    const zones: ZoneNetState[] = [
      { id: 'z1', ownerId: 'p_dd', kind: 'DD_SHADOW_MINE', x: 10, y: 10, radius: 120, remaining: 0.1, duration: 0.45 },
      { id: 'z2', ownerId: 'p_t', kind: 'TANK_SHOCKWAVE', x: 0, y: 0, radius: 175, remaining: 0.1, duration: 0.22, dirX: 1, dirY: 0, angleRad: 2.09 },
      { id: 'z3', ownerId: 'p_t', kind: 'TANK_TAUNT_NOVA', x: 0, y: 0, radius: 260, remaining: 0.15, duration: 0.35 },
      { id: 'z4', ownerId: 'p_heal', kind: 'HEAL_OVERCHARGE_NOVA', x: 120, y: 40, radius: 240, remaining: 0.2, duration: 0.4 },
      { id: 'z5', ownerId: 'p_heal', kind: 'HOT_ZONE', x: 120, y: 40, radius: 110, remaining: 2.5, duration: 4.5 },
      { id: 'z6', ownerId: 'p_t', kind: 'GRAVITY_ZONE', x: -50, y: -50, radius: 280, remaining: 2.0, duration: 4.0 },
      { id: 'z7', ownerId: 'boss', kind: 'HAZARD_ZONE', variant: 'BOSS_VOID_PULSE', x: 0, y: 0, radius: 700, remaining: 0.3, duration: 1.5 },
      { id: 'z8', ownerId: 'boss', kind: 'HAZARD_ZONE', variant: 'BOSS_HEAVY_CRUSH', x: 20, y: 20, radius: 115, remaining: 0.2, duration: 1.2 },
      { id: 'z9', ownerId: 'e_bruiser', kind: 'HAZARD_ZONE', variant: 'ENEMY_CLEAVE', x: -160, y: 80, radius: 95, remaining: 0.3, duration: 0.8 },
      { id: 'z10', ownerId: 'e_spitter', kind: 'HAZARD_ZONE', variant: 'ENEMY_HAZARD', x: 180, y: -50, radius: 85, remaining: 0.3, duration: 0.9 },
    ];

    const events: WorldEvent[] = [
      { type: 'ability_cast', playerId: 'p_dd', role: 'DD', slot: 1, x: 0, y: 0, aimX: 1, aimY: 0 },
      { type: 'ability_cast', playerId: 'p_dd', role: 'DD', slot: 2, x: 0, y: 0, aimX: 1, aimY: 0 },
      { type: 'ability_cast', playerId: 'p_heal', role: 'HEAL', slot: 1, x: 120, y: 40, aimX: -1, aimY: 0 },
      { type: 'projectile_destroy', id: 'pr1', x: 100, y: 0, kind: 'DD_PLASMA' },
      { type: 'projectile_destroy', id: 'pr2', x: 110, y: 20, kind: 'HEAL_BOLT' },
      { type: 'zone_detonate', kind: 'DD_SHADOW_MINE', x: 10, y: 10, radius: 120 },
      { type: 'zone_detonate', kind: 'HAZARD_ZONE', variant: 'BOSS_HEAVY_CRUSH', x: 20, y: 20, radius: 115 },
      { type: 'zone_detonate', kind: 'HAZARD_ZONE', variant: 'BOSS_VOID_PULSE', x: 0, y: 0, radius: 700 },
      { type: 'zone_detonate', kind: 'HAZARD_ZONE', variant: 'ENEMY_CLEAVE', x: -160, y: 80, radius: 95 },
      { type: 'damage', sourceId: 'p_dd', targetId: 'e_spitter', amount: 24, absorbed: 0, x: 180, y: -50, kind: 'ABILITY_1', isProc: false },
      { type: 'heal', sourceId: 'p_heal', targetId: 'p_dd', effectiveHeal: 34, overheal: 0, x: 0, y: 0, isProc: false },
      { type: 'death', targetId: 'e_bruiser', killerId: 'p_dd', x: -160, y: 80, isPlayer: false },
      { type: 'perk_fx', fxKind: 'AOE_SPLASH', sourceId: 'p_dd', x: 180, y: -50, radius: 95 },
      { type: 'perk_fx', fxKind: 'THORNS_NOVA', sourceId: 'p_t', x: 0, y: 0, radius: 190 },
      { type: 'perk_fx', fxKind: 'EXECUTE_CRIT', sourceId: 'p_dd', x: 180, y: -50 },
      { type: 'perk_fx', fxKind: 'CHAIN_LIGHTNING', sourceId: 'p_dd', x: 180, y: -50, targetX: -160, targetY: 80 },
      { type: 'perk_fx', fxKind: 'OVERHEAL_BEAM', sourceId: 'p_heal', x: 120, y: 40, targetX: 180, targetY: -50 },
      { type: 'perk_fx', fxKind: 'SEISMIC_CLEAVE', sourceId: 'p_t', x: 0, y: 0, dirX: 1, dirY: 0, radius: 290, angleRad: 1.25 },
    ];

    fxRenderer.pushEvents(events);
    fxRenderer.renderGroundZones(mock.ctx, zones, 12345);
    fxRenderer.renderXpOrbs(
      mock.ctx,
      [
        { id: 'o1', x: 40, y: 40, value: 20, radius: 8 },
        { id: 'o2', x: -40, y: -40, value: 80, radius: 10, droppedByPlayerId: 'p_dd' },
      ],
      'p_dd',
      12345
    );
    fxRenderer.renderAggroLines(mock.ctx, enemies, [healAlly], self);
    fxRenderer.renderTetherLines(mock.ctx, [healAlly], self, 12345);
    fxRenderer.updateAndRenderPlayerTrails(mock.ctx, [healAlly], self, 0.05);
    entityRenderer.render(mock.ctx, {
      self,
      players: [healAlly],
      enemies,
      projectiles,
      zones,
      xpOrbs: [],
      dt: 0.05,
      nowMs: 12345,
    });
    fxRenderer.renderOverlayFx(mock.ctx, 0.05);

    expect(mock.saveCount()).toBeGreaterThan(20);
    expect(mock.saveCount()).toBe(mock.restoreCount());
    expect(mock.lineToCount()).toBeGreaterThan(50);
  });

  it('maps every WorldEvent type and PerkFxKind purely via eventToFxSpecs', () => {
    const fixedRng = () => 0.5;

    const dmgUnshielded = eventToFxSpecs(
      {
        type: 'damage',
        sourceId: 'p1',
        targetId: 'e1',
        amount: 42.6,
        absorbed: 0,
        x: 10,
        y: 20,
        kind: 'ABILITY_1',
        isProc: false,
      },
      fixedRng
    );
    expect(dmgUnshielded.floatingNumbers[0]).toMatchObject({
      text: '-43',
      color: '#ff2a55',
      fontSize: 14,
    });
    expect(dmgUnshielded.slashFx[0]?.kind).toBe('HIT_TICK');

    const dmgShielded = eventToFxSpecs(
      {
        type: 'damage',
        sourceId: 'e1',
        targetId: 'p1',
        amount: 10,
        absorbed: 10,
        x: 0,
        y: 0,
        kind: 'ENEMY_MELEE',
        isProc: true,
      },
      fixedRng
    );
    expect(dmgShielded.floatingNumbers[0]).toMatchObject({
      color: '#00a8ff',
      fontSize: 12,
    });

    const healBatch = eventToFxSpecs(
      {
        type: 'heal',
        sourceId: 'h1',
        targetId: 'p1',
        effectiveHeal: 25,
        overheal: 0,
        x: 5,
        y: 5,
        isProc: false,
      },
      fixedRng
    );
    expect(healBatch.floatingNumbers[0]?.text).toBe('+25');
    expect(healBatch.sparks).toHaveLength(1);
    expect(healBatch.sparks[0]?.shape).toBe('PLUS');

    const zeroHealBatch = eventToFxSpecs({
      type: 'heal',
      sourceId: 'h1',
      targetId: 'p1',
      effectiveHeal: 0,
      overheal: 25,
      x: 5,
      y: 5,
      isProc: false,
    });
    expect(zeroHealBatch.floatingNumbers).toHaveLength(0);

    const deathBatch = eventToFxSpecs(
      {
        type: 'death',
        targetId: 'e1',
        killerId: 'p1',
        x: 10,
        y: 20,
        isPlayer: false,
      },
      fixedRng
    );
    expect(deathBatch.burstWaves[0]?.kind).toBe('SHATTER_DEATH');
    expect(deathBatch.sparks).toHaveLength(7);

    const dashCast = eventToFxSpecs(
      {
        type: 'ability_cast',
        playerId: 'dd1',
        role: 'DD',
        slot: 2,
        x: 0,
        y: 0,
        aimX: 1,
        aimY: 0,
      },
      fixedRng
    );
    expect(dashCast.slashFx[0]?.kind).toBe('DASH_RIFT');
    expect(dashCast.dashTriggers).toHaveLength(1);

    const spawnBatch = eventToFxSpecs({
      type: 'projectile_spawn',
      id: 'pr1',
      ownerId: 'dd1',
      role: 'DD',
      kind: 'DD_PLASMA',
      x: 0,
      y: 0,
      vx: 100,
      vy: 0,
      radius: 7,
      ttl: 1,
    });
    expect(spawnBatch.sparks).toHaveLength(0);

    expect(
      eventToFxSpecs(
        { type: 'projectile_destroy', id: 'pr2', x: 0, y: 0, kind: 'HEAL_BOLT' },
        fixedRng
      ).sparks[0]?.shape
    ).toBe('PLUS');
    expect(
      eventToFxSpecs(
        { type: 'projectile_destroy', id: 'pr1', x: 0, y: 0, kind: 'DD_PLASMA' },
        fixedRng
      ).sparks[0]?.shape
    ).toBe('SHARD');

    expect(
      eventToFxSpecs(
        { type: 'zone_detonate', kind: 'DD_SHADOW_MINE', x: 0, y: 0, radius: 100 },
        fixedRng
      ).burstWaves[0]?.kind
    ).toBe('EXPLOSIVE_STAR');
    expect(
      eventToFxSpecs(
        {
          type: 'zone_detonate',
          kind: 'HAZARD_ZONE',
          variant: 'BOSS_VOID_PULSE',
          x: 0,
          y: 0,
          radius: 700,
        },
        fixedRng
      ).burstWaves[0]?.kind
    ).toBe('VOID_RIPPLE');

    const perkKinds: PerkFxKind[] = [
      'AOE_SPLASH',
      'THORNS_NOVA',
      'EXECUTE_CRIT',
      'CHAIN_LIGHTNING',
      'OVERHEAL_BEAM',
      'SEISMIC_CLEAVE',
    ];
    expect(Object.keys(PERK_FX_MAPPERS).sort()).toEqual([...perkKinds].sort());
    for (const fxKind of perkKinds) {
      const batch = eventToFxSpecs(
        { type: 'perk_fx', fxKind, sourceId: 'p1', x: 0, y: 0 },
        fixedRng
      );
      const totalItems =
        batch.burstWaves.length +
        batch.slashFx.length +
        batch.beams.length +
        batch.floatingNumbers.length;
      expect(totalItems).toBeGreaterThan(0);
    }
  });

  it('keeps client visual registries exhaustive across ZoneKind, EnemyArchetypeId, cosmetics, and ROLE_CONFIGS colors', () => {
    const zoneKinds: ZoneKind[] = [
      'DD_SHADOW_MINE',
      'TANK_SHOCKWAVE',
      'TANK_TAUNT_NOVA',
      'HEAL_OVERCHARGE_NOVA',
      'HAZARD_ZONE',
      'HOT_ZONE',
      'GRAVITY_ZONE',
      'BOSS_SOAK_ZONE',
      'BOSS_SAFE_ZONE',
    ];
    expect(Object.keys(ZONE_VISUAL_RENDERERS).sort()).toEqual([...zoneKinds].sort());

    for (const archId of Object.keys(ENEMY_ARCHETYPES)) {
      expect(archId in ENEMY_VISUAL_RENDERERS).toBe(true);
    }
    expect(BOSS_CONFIG.id in ENEMY_VISUAL_RENDERERS).toBe(true);
    expect(Object.keys(ENEMY_VISUAL_RENDERERS).sort()).toEqual(
      [...ENEMY_ARCHETYPE_IDS].sort()
    );

    expect(Object.keys(PROJECTILE_VISUAL_RENDERERS).sort()).toEqual([
      'DD_PLASMA',
      'HEAL_BOLT',
    ]);

    const catalogSkins = Object.values(COSMETIC_ITEMS)
      .filter((i) => i.category === 'SKIN')
      .map((i) => i.id)
      .sort();
    expect(Object.keys(PLAYER_SKIN_RENDERERS).sort()).toEqual(catalogSkins);
    expect([...PLAYER_SKIN_IDS].sort()).toEqual(catalogSkins);

    const catalogTrails = Object.values(COSMETIC_ITEMS)
      .filter((i) => i.category === 'TRAIL')
      .map((i) => i.id)
      .sort();
    expect(Object.keys(PLAYER_TRAIL_EMITTERS).sort()).toEqual(catalogTrails);
    expect([...PLAYER_TRAIL_IDS].sort()).toEqual(catalogTrails);

    expect(getRoleColor('DD')).toBe(ROLE_CONFIGS.DD.color);
    expect(getRoleColor('TANK')).toBe(ROLE_CONFIGS.TANK.color);
    expect(getRoleColor('HEAL')).toBe(ROLE_CONFIGS.HEAL.color);
    expect(getRoleColor('GENERIC')).toBe(GENERIC_PERK_COLOR);
  });

  it('separates beneficial stand-in zones, allied safe zones, and enemy danger hazards into distinct color families', () => {
    const renderZoneColors = (zone: ZoneNetState): string[] => {
      const mock = createMockCanvasContext();
      ZONE_VISUAL_RENDERERS[zone.kind](mock.ctx, zone, 12345);
      expect(mock.saveCount()).toBe(mock.restoreCount());
      return mock.usedColors();
    };

    const dangerForbidden = [
      ZONE_COLOR_PALETTE.danger.crimson,
      ZONE_COLOR_PALETTE.danger.red,
      ZONE_COLOR_PALETTE.danger.orangeRed,
      '#ff2a55',
      '#f43f5e',
      '#fb923c',
    ];
    const enemyPurpleForbidden = ['#a855f7', '#c084fc', '#e879f9', '#09051a'];

    // 1. Beneficial stand-in zones: green / lime only
    for (const kind of ['HOT_ZONE', 'HEAL_OVERCHARGE_NOVA'] as const) {
      const colors = renderZoneColors({
        id: `z_${kind}`,
        ownerId: 'p_heal',
        kind,
        x: 0,
        y: 0,
        radius: 120,
        remaining: 1.2,
        duration: 2.5,
      });
      expect(colors).toContain(ZONE_COLOR_PALETTE.beneficial.primary);
      for (const bad of dangerForbidden) {
        expect(colors).not.toContain(bad);
      }
    }

    // 2. Allied safe control & offense zones: cool blue / cyan only (no red/orange danger, no enemy purple)
    for (const kind of [
      'GRAVITY_ZONE',
      'DD_SHADOW_MINE',
      'TANK_SHOCKWAVE',
      'TANK_TAUNT_NOVA',
    ] as const) {
      const colors = renderZoneColors({
        id: `z_${kind}`,
        ownerId: 'p_ally',
        kind,
        x: 0,
        y: 0,
        radius: 150,
        remaining: 0.1,
        duration: 0.45,
        dirX: 1,
        dirY: 0,
        angleRad: 2.0,
      });
      for (const bad of [...dangerForbidden, ...enemyPurpleForbidden]) {
        expect(colors).not.toContain(bad);
      }
    }

    // 3. Enemy & boss hazard zones: danger red / orange-red only (never beneficial green or allied cyan)
    const friendlyForbidden = [
      ZONE_COLOR_PALETTE.beneficial.primary,
      ZONE_COLOR_PALETTE.beneficial.secondary,
      ZONE_COLOR_PALETTE.alliedSafe.tankPrimary,
      ZONE_COLOR_PALETTE.alliedSafe.cyanPrimary,
      '#38bdf8',
    ];
    for (const variant of [
      'BOSS_VOID_PULSE',
      'BOSS_HEAVY_CRUSH',
      'BOSS_MICRO_AOE',
      'BOSS_RING_OUTER',
      'BOSS_BEAM_LANE',
      'BOSS_SECTOR_SWEEP',
      'BOSS_SINGULARITY',
      'BOSS_LABYRINTH_ARC',
      'BOSS_LABYRINTH_WALL',
      'BOSS_LABYRINTH_PULSE',
      'ENEMY_CLEAVE',
      'ENEMY_HAZARD',
    ] as const) {
      for (const active of variant === 'BOSS_LABYRINTH_ARC' ||
      variant === 'BOSS_LABYRINTH_WALL'
        ? [false, true]
        : [undefined]) {
        const colors = renderZoneColors({
          id: `z_${variant}_${String(active)}`,
          ownerId: 'enemy',
          kind: 'HAZARD_ZONE',
          variant,
          x: 0,
          y: 0,
          radius: variant === 'BOSS_VOID_PULSE' ? 700 : 260,
          innerRadius: variant === 'BOSS_RING_OUTER' ? 120 : 100,
          halfWidth: 36,
          dirX: 1,
          dirY: 0,
          angleRad: Math.PI / 4,
          active,
          remaining: 0.15,
          duration: 1.2,
        });
        const hasDangerRedOrOrange = colors.some(
          (c) =>
            c === ZONE_COLOR_PALETTE.danger.crimson ||
            c === ZONE_COLOR_PALETTE.danger.orangeRed ||
            c.includes('220, 38, 38') ||
            c.includes('239, 68, 68') ||
            c.includes('255, 30, 45') ||
            c.includes('255, 87, 34')
        );
        expect(hasDangerRedOrOrange).toBe(true);
        for (const safeColor of friendlyForbidden) {
          expect(colors).not.toContain(safeColor);
        }
      }
    }

    // 3b. Boss mechanic objective zones render cleanly with balanced canvas state
    for (const kind of ['BOSS_SOAK_ZONE', 'BOSS_SAFE_ZONE'] as const) {
      const colors = renderZoneColors({
        id: `z_${kind}`,
        ownerId: 'boss',
        kind,
        x: 0,
        y: 0,
        radius: 140,
        remaining: 1.2,
        duration: 2.5,
      });
      expect(colors).toContain(ZONE_COLOR_PALETTE.mechanic.primary);
    }

    // 3c. All 5 boss archetypes render with balanced save/restore state (including shield ring)
    for (const bossId of [
      'OMEGA_CORE',
      'PYROCLAST_TITAN',
      'LABYRINTH_WEAVER',
      'TEMPEST_SERAPH',
      'DREAD_MONOLITH',
    ] as const) {
      const mock = createMockCanvasContext();
      ENEMY_VISUAL_RENDERERS[bossId](
        mock.ctx,
        {
          id: `boss_${bossId}`,
          tier: 'BOSS',
          archetypeId: bossId,
          name: bossId,
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          hp: 1000,
          maxHp: 1000,
          radius: 64,
          targetPlayerId: null,
          tauntedUntil: 0,
          castProgress: 0,
          effects: [],
        },
        {
          self: null,
          players: [],
          enemies: [],
          projectiles: [],
          zones: [],
          xpOrbs: [],
          worldBoss: {
            runPhase: 'BOSS_FIGHT',
            name: bossId,
            hp: 1000,
            maxHp: 1000,
            bossPhase: 2,
            currentAttack: null,
            countdown: 120,
            enrageAt: 300,
            shieldActive: true,
          },
          dt: 0.016,
          nowMs: 12345,
        }
      );
      expect(mock.saveCount()).toBe(mock.restoreCount());
    }

    // 4. Allied AoE perk bursts and mine detonations stay cool blue/cyan; enemy detonations stay danger red/orange
    const fixedRng = () => 0.5;
    const mineBurst = eventToFxSpecs(
      { type: 'zone_detonate', kind: 'DD_SHADOW_MINE', x: 0, y: 0, radius: 120 },
      fixedRng
    );
    expect(mineBurst.burstWaves[0]?.color).toBe('#22d3ee');

    const soakBurst = eventToFxSpecs(
      { type: 'zone_detonate', kind: 'BOSS_SOAK_ZONE', x: 0, y: 0, radius: 145 },
      fixedRng
    );
    expect(soakBurst.burstWaves[0]?.color).toBe('#fbbf24');

    const splashBurst = eventToFxSpecs(
      { type: 'perk_fx', fxKind: 'AOE_SPLASH', sourceId: 'dd1', x: 0, y: 0, radius: 95 },
      fixedRng
    );
    expect(splashBurst.burstWaves[0]?.color).toBe('#38bdf8');

    const seismicBeam = eventToFxSpecs(
      { type: 'perk_fx', fxKind: 'SEISMIC_CLEAVE', sourceId: 't1', x: 0, y: 0 },
      fixedRng
    );
    expect(seismicBeam.beams[0]?.color).toBe('#00a8ff');

    const crushBurst = eventToFxSpecs(
      {
        type: 'zone_detonate',
        kind: 'HAZARD_ZONE',
        variant: 'BOSS_HEAVY_CRUSH',
        x: 0,
        y: 0,
        radius: 115,
      },
      fixedRng
    );
    expect(crushBurst.burstWaves[0]?.color).toBe('#ff1e2d');
  });
});
