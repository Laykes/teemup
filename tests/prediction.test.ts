import { describe, expect, it } from 'vitest';
import { EntityInterpolator } from '../src/client/net/interpolation.js';
import { ClientPrediction } from '../src/client/net/prediction.js';
import { GameWorld } from '../src/server/gameWorld.js';
import { TICK_DT } from '../src/shared/config.js';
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
    prediction.reconcile(world.buildSnapshotForPlayer(serverPlayer));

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

    const snapMid = world.buildSnapshotForPlayer(serverPlayer);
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

    const snapFinal = world.buildSnapshotForPlayer(serverPlayer);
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

    const snap1 = world.buildSnapshotForPlayer(dd);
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
});
