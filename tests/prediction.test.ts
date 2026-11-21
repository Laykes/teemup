import { describe, expect, it } from 'vitest';
import { EntityInterpolator } from '../src/client/net/interpolation.js';
import {
  ClientPrediction,
  MAX_PENDING_INPUTS,
} from '../src/client/net/prediction.js';
import { GameWorld } from '../src/server/gameWorld.js';
import { addEffect } from '../src/server/systems/effectSystem.js';
import { invalidatePlayerStats } from '../src/server/systems/perkSystem.js';
import { buildSnapshotForPlayer } from '../src/server/systems/snapshotBuilder.js';
import { ROLE_CONFIGS, TICK_DT } from '../src/shared/config.js';
import type { PlayerInput } from '../src/shared/types.js';

describe('Client Prediction, Reconciliation & Event Projectile Sync', () => {
  it('predicts movement & DD Phase-Dash identically to server under 100ms latency', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const serverPlayer = world.addPlayer({
      id: 'dd_1',
      name: 'Dasher',
      role: 'DD',
      x: 2000,
      y: 0,
    });

    const prediction = new ClientPrediction();
    prediction.reconcile(buildSnapshotForPlayer(world, serverPlayer));

    const inputs: PlayerInput[] = [];
    for (let seq = 1; seq <= 8; seq++) {
      const input: PlayerInput = {
        seq,
        moveX: 0,
        moveY: 1,
        aimX: 1,
        aimY: 0,
        ability1: false,
        ability2: seq === 2, // trigger DD dash on seq 2
      };
      inputs.push(input);
      prediction.applyLocalInput(input, TICK_DT);
    }

    const predictedBeforeAck = prediction.getRawState()!;

    // Server processes first 4 inputs (simulating 4 ticks acked, 4 ticks still in flight)
    for (let i = 0; i < 4; i++) {
      world.queuePlayerInput(serverPlayer.id, inputs[i]);
      world.step(TICK_DT);
    }

    const snapMid = buildSnapshotForPlayer(world, serverPlayer);
    expect(snapMid.ackSeq).toBe(4);

    prediction.reconcile(snapMid);
    const reconciledMid = prediction.getRawState()!;
    expect(reconciledMid.x).toBeCloseTo(predictedBeforeAck.x, 4);
    expect(reconciledMid.y).toBeCloseTo(predictedBeforeAck.y, 4);
    expect(prediction.getPendingCount()).toBe(4);

    // Server processes remaining 4 inputs
    for (let i = 4; i < 8; i++) {
      world.queuePlayerInput(serverPlayer.id, inputs[i]);
      world.step(TICK_DT);
    }

    const snapFinal = buildSnapshotForPlayer(world, serverPlayer);
    prediction.reconcile(snapFinal);
    const finalState = prediction.getRawState()!;
    expect(finalState.x).toBeCloseTo(serverPlayer.x, 4);
    expect(finalState.y).toBeCloseTo(serverPlayer.y, 4);
    expect(prediction.getPendingCount()).toBe(0);
  });

  it('syncs ballistic projectiles via spawn/destroy events rather than per-tick snapshots', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const dd = world.addPlayer({
      id: 'dd_1',
      name: 'Shooter',
      role: 'DD',
      x: 2000,
      y: 0,
    });

    const interpolator = new EntityInterpolator();

    world.queuePlayerInput(dd.id, {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimX: 1,
      aimY: 0,
      ability1: true,
      ability2: false,
    });
    world.step(TICK_DT);

    const snap1 = buildSnapshotForPlayer(world, dd, world.lastTickEvents);
    const spawnEvents = snap1.events.filter(
      (e) => e.type === 'projectile_spawn'
    );
    expect(spawnEvents).toHaveLength(1);
    // Already-known ballistic projectile is NOT duplicated in snapshot.projectiles[]
    expect(snap1.projectiles).toHaveLength(0);

    interpolator.pushSnapshot(snap1, 1000);
    interpolator.stepClientEntities(TICK_DT);
    const view1 = interpolator.getInterpolatedView(1040);
    expect(view1.projectiles).toHaveLength(1);
  });

  it('syncs DD Phase-Dash cooldown and OVERCHARGE move speed under CDR and OVERCHARGE effects', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const serverPlayer = world.addPlayer({
      id: 'dd_cdr',
      name: 'HasteDasher',
      role: 'DD',
      x: 0,
      y: 0,
    });

    addEffect(serverPlayer, {
      type: 'CDR',
      sourceId: serverPlayer.id,
      magnitude: 0.4,
      stacks: 1,
      expiresAt: 10,
      stackRule: 'REFRESH',
    });
    addEffect(serverPlayer, {
      type: 'OVERCHARGE',
      sourceId: 'healer_1',
      magnitude: 0.3,
      stacks: 1,
      expiresAt: 10,
      stackRule: 'REFRESH',
    });
    invalidatePlayerStats(serverPlayer);

    const prediction = new ClientPrediction();
    const snap0 = buildSnapshotForPlayer(world, serverPlayer);
    expect(snap0.self.cooldownMul).toBeCloseTo(0.6, 5);
    prediction.reconcile(snap0);

    // 4 unacked ticks while dashes + overcharged movement run in client prediction
    for (let seq = 1; seq <= 4; seq++) {
      const input: PlayerInput = {
        seq,
        moveX: 1,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        ability1: false,
        ability2: seq === 1,
      };
      prediction.applyLocalInput(input, TICK_DT);
      world.queuePlayerInput(serverPlayer.id, input);
      world.step(TICK_DT);

      const pred = prediction.getRawState()!;
      const expectedCdTotal = ROLE_CONFIGS.DD.ability2.cooldown * 0.6;
      expect(pred.cd2Total).toBeCloseTo(expectedCdTotal, 5);
      expect(pred.cd2Remaining).toBeCloseTo(
        Math.max(0, serverPlayer.cd2Until - world.time),
        5
      );
      expect(pred.x).toBeCloseTo(serverPlayer.x, 4);
      expect(pred.y).toBeCloseTo(serverPlayer.y, 4);
    }

    const lateSnap = buildSnapshotForPlayer(world, serverPlayer);
    prediction.reconcile(lateSnap);
    expect(prediction.getPendingCount()).toBe(0);
    expect(prediction.getRawState()!.x).toBeCloseTo(serverPlayer.x, 4);
  });

  it('applies variable-magnitude SLOW and expires it at the same tick as the server', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const serverPlayer = world.addPlayer({
      id: 'dd_slow',
      name: 'SlowedRunner',
      role: 'DD',
      x: 0,
      y: 0,
    });

    // 65% slow expiring on tick 3 (distinct from Tank's default slowMagnitude)
    addEffect(serverPlayer, {
      type: 'SLOW',
      sourceId: 'grav_1',
      magnitude: 0.65,
      stacks: 1,
      expiresAt: TICK_DT * 3,
      stackRule: 'MAX',
    });

    const prediction = new ClientPrediction();
    const snap0 = buildSnapshotForPlayer(world, serverPlayer);
    expect(snap0.self.effects[0]?.magnitude).toBeCloseTo(0.65, 5);
    prediction.reconcile(snap0);

    for (let seq = 1; seq <= 5; seq++) {
      const input: PlayerInput = {
        seq,
        moveX: 1,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        ability1: false,
        ability2: false,
      };
      prediction.applyLocalInput(input, TICK_DT);
      world.queuePlayerInput(serverPlayer.id, input);
      world.step(TICK_DT);

      const pred = prediction.getRawState()!;
      expect(pred.x).toBeCloseTo(serverPlayer.x, 4);
      expect(pred.y).toBeCloseTo(serverPlayer.y, 4);
      expect(pred.effects).toHaveLength(serverPlayer.effects.length);
    }
  });

  it('interpolates local movement and aim smoothly across sub-tick render frames without reconciliation pops', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const serverPlayer = world.addPlayer({
      id: 'smooth_1',
      name: 'Glider',
      role: 'DD',
      x: 100,
      y: 200,
    });

    const prediction = new ClientPrediction();
    prediction.reconcile(buildSnapshotForPlayer(world, serverPlayer));

    // Step 1 local tick moving right and rotating aim across -PI/+PI seam
    prediction.applyLocalInput(
      {
        seq: 1,
        moveX: 1,
        moveY: 0,
        aimX: Math.cos(3.0),
        aimY: Math.sin(3.0),
        ability1: false,
        ability2: false,
      },
      TICK_DT
    );
    prediction.applyLocalInput(
      {
        seq: 2,
        moveX: 1,
        moveY: 0,
        aimX: Math.cos(-3.0),
        aimY: Math.sin(-3.0),
        ability1: false,
        ability2: false,
      },
      TICK_DT
    );

    const stepDist = ROLE_CONFIGS.DD.speed * TICK_DT;
    const rawAfter2 = prediction.getRawState()!;
    expect(rawAfter2.x).toBeCloseTo(100 + stepDist * 2, 4);

    // Sub-tick frames (e.g., 120Hz -> 33% / 67% between tick 1 and tick 2)
    const renderStart = prediction.getRenderSelf(0.01, 0)!;
    const renderMid = prediction.getRenderSelf(0.01, 0.5)!;
    const renderEnd = prediction.getRenderSelf(0.01, 1)!;

    expect(renderStart.x).toBeCloseTo(100 + stepDist, 4);
    expect(renderMid.x).toBeCloseTo(100 + stepDist * 1.5, 4);
    expect(renderEnd.x).toBeCloseTo(100 + stepDist * 2, 4);

    // Aim rotated shortest way through PI (~-1, 0), not across 0 (+1, 0)
    const renderMidAim = prediction.getRenderSelf(0.01, 0.5)!;
    expect(renderMidAim.aimX).toBeLessThan(-0.99);
    expect(Math.hypot(renderMidAim.aimX, renderMidAim.aimY)).toBeCloseTo(1, 5);

    // Now simulate server applying a SLOW before seq 2, causing a mid-tick discrepancy
    prediction.getRenderSelf(0.001, 0.5); // set lastRenderAlpha = 0.5
    const visualBeforeReconcile = prediction.peekVisualPosition()!;

    world.queuePlayerInput(serverPlayer.id, {
      seq: 1,
      moveX: 1,
      moveY: 0,
      aimX: 1,
      aimY: 0,
      ability1: false,
      ability2: false,
    });
    world.step(TICK_DT);
    addEffect(serverPlayer, {
      type: 'SLOW',
      sourceId: 'enemy_1',
      magnitude: 0.5,
      stacks: 1,
      expiresAt: 10,
      stackRule: 'MAX',
    });

    prediction.reconcile(buildSnapshotForPlayer(world, serverPlayer));

    // Visual position immediately after reconcile remains continuous (zero frame pop)
    const visualRightAfterReconcile = prediction.getRenderSelf(0, 0.5)!;
    expect(visualRightAfterReconcile.x).toBeCloseTo(visualBeforeReconcile.x, 4);
    expect(visualRightAfterReconcile.y).toBeCloseTo(visualBeforeReconcile.y, 4);

    // Error smoothly decays toward the corrected server-predicted trajectory
    const settled = prediction.getRenderSelf(0.5, 1)!;
    expect(settled.x).toBeCloseTo(prediction.getRawState()!.x, 1);
  });

  it('heals minor jitter gaps in server inputQueue without losing ability presses', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const player = world.addPlayer({
      id: 'jitter_1',
      name: 'JitterTest',
      role: 'DD',
      x: 0,
      y: 0,
    });

    // Tick 1: normal input seq 1
    world.queuePlayerInput(player.id, {
      seq: 1,
      moveX: 1,
      moveY: 0,
      aimX: 1,
      aimY: 0,
      ability1: false,
      ability2: false,
    });
    world.step(TICK_DT);
    expect(player.lastAckSeq).toBe(1);

    // Tick 2: packet delayed -> empty inputQueue on server (server advances 1 tick using lastProcessedInput)
    world.step(TICK_DT);
    expect(player.lastAckSeq).toBe(1);

    // Tick 3: delayed seq 2 (with ability2 dash!) and seq 3 arrive together
    world.queuePlayerInput(player.id, {
      seq: 2,
      moveX: 1,
      moveY: 0,
      aimX: 1,
      aimY: 0,
      ability1: false,
      ability2: true,
    });
    world.queuePlayerInput(player.id, {
      seq: 3,
      moveX: 1,
      moveY: 0,
      aimX: 1,
      aimY: 0,
      ability1: false,
      ability2: false,
    });
    world.step(TICK_DT);

    // Server caught ackSeq back up to 3 and preserved the ability2 dash from seq 2
    expect(player.lastAckSeq).toBe(3);
    expect(player.inputQueue).toHaveLength(0);
    expect(player.dashUntil).toBeGreaterThan(world.time);
  });

  it('caps pendingInputs at MAX_PENDING_INPUTS (60) under sustained packet loss', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const serverPlayer = world.addPlayer({
      id: 'dd_cap',
      name: 'LossyRunner',
      role: 'DD',
      x: 0,
      y: 0,
    });

    const prediction = new ClientPrediction();
    prediction.reconcile(buildSnapshotForPlayer(world, serverPlayer));

    for (let seq = 1; seq <= 120; seq++) {
      prediction.applyLocalInput(
        {
          seq,
          moveX: 1,
          moveY: 0,
          aimX: 1,
          aimY: 0,
          ability1: false,
          ability2: false,
        },
        TICK_DT
      );
      expect(prediction.getPendingCount()).toBeLessThanOrEqual(
        MAX_PENDING_INPUTS
      );
    }

    expect(prediction.getPendingCount()).toBe(MAX_PENDING_INPUTS);
  });

  it('updates cooldownMul when CDR expires during pending-input replay so DD dash cooldown matches server', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const serverPlayer = world.addPlayer({
      id: 'dd_cdr_expire',
      name: 'CdrExpiry',
      role: 'DD',
      x: 0,
      y: 0,
    });

    // Apply 40% CDR that expires on tick 2
    addEffect(serverPlayer, {
      type: 'CDR',
      sourceId: serverPlayer.id,
      magnitude: 0.4,
      stacks: 1,
      expiresAt: TICK_DT * 2,
      stackRule: 'REFRESH',
    });
    invalidatePlayerStats(serverPlayer);

    const prediction = new ClientPrediction();
    const snap0 = buildSnapshotForPlayer(world, serverPlayer);
    expect(snap0.self.cooldownMul).toBeCloseTo(0.6, 5);
    prediction.reconcile(snap0);

    // Push 4 unacked inputs; DD casts Phase-Dash on tick 3 (AFTER CDR has expired on tick 2)
    const inputs: PlayerInput[] = [];
    for (let seq = 1; seq <= 4; seq++) {
      const input: PlayerInput = {
        seq,
        moveX: 1,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        ability1: false,
        ability2: seq === 3,
      };
      inputs.push(input);
      prediction.applyLocalInput(input, TICK_DT);
    }

    // Reconcile against tick 1 (CDR still active in snap1, expires during pending replay of seq 2..4)
    world.queuePlayerInput(serverPlayer.id, inputs[0]);
    world.step(TICK_DT);
    prediction.reconcile(buildSnapshotForPlayer(world, serverPlayer));

    // Step server through ticks 2..4 so server casts dash on tick 3 with full unreduced cooldown
    for (let i = 1; i < 4; i++) {
      world.queuePlayerInput(serverPlayer.id, inputs[i]);
      world.step(TICK_DT);
    }

    const predicted = prediction.getRawState()!;
    expect(predicted.cooldownMul).toBeCloseTo(1.0, 5);
    expect(predicted.cd2Total).toBeCloseTo(ROLE_CONFIGS.DD.ability2.cooldown, 5);
    expect(predicted.cd2Remaining).toBeCloseTo(
      Math.max(0, serverPlayer.cd2Until - world.time),
      5
    );
  });
});
