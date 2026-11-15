import { describe, expect, it } from 'vitest';
import { EntityInterpolator } from '../src/client/net/interpolation.js';
import { ClientPrediction } from '../src/client/net/prediction.js';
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

    const snap1 = buildSnapshotForPlayer(world, dd);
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
});
