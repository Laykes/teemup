import { describe, expect, it } from 'vitest';
import { SpatialHash } from '../src/server/spatial/spatialHash.js';
import type { SpatialEntity } from '../src/shared/types.js';

describe('SpatialHash', () => {
  it('inserts and finds entity in radius, including entity radius', () => {
    const grid = new SpatialHash<SpatialEntity>(100);
    const e1: SpatialEntity = { id: 'e1', x: 100, y: 100, radius: 20 };
    const eFar: SpatialEntity = { id: 'eFar', x: 500, y: 500, radius: 10 };

    grid.insert(e1);
    grid.insert(eFar);

    const hits = grid.queryRadius(100, 160, 40);
    expect(hits.map((h) => h.id)).toContain('e1');
    expect(hits.map((h) => h.id)).not.toContain('eFar');

    const misses = grid.queryRadius(100, 160, 39);
    expect(misses.map((h) => h.id)).not.toContain('e1');
  });

  it('deduplicates entities spanning multiple grid cells', () => {
    const grid = new SpatialHash<SpatialEntity>(50);
    const big: SpatialEntity = { id: 'big', x: 50, y: 50, radius: 60 };
    grid.insert(big);

    const query = grid.queryRadius(50, 50, 100);
    expect(query).toHaveLength(1);
    expect(query[0].id).toBe('big');
  });

  it('rebuild clears old entities and inserts new', () => {
    const grid = new SpatialHash<SpatialEntity>(100);
    const e1: SpatialEntity = { id: 'e1', x: 50, y: 50, radius: 10 };
    grid.insert(e1);

    const e2: SpatialEntity = { id: 'e2', x: 50, y: 50, radius: 10 };
    grid.rebuild([e2]);

    const results = grid.queryRadius(50, 50, 50);
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('e2');
  });

  it('queryCone filters targets by range and direction angle', () => {
    const grid = new SpatialHash<SpatialEntity>(100);
    const inFront: SpatialEntity = { id: 'front', x: 100, y: 0, radius: 10 };
    const behind: SpatialEntity = { id: 'behind', x: -100, y: 0, radius: 10 };
    const flank: SpatialEntity = { id: 'flank', x: 0, y: 100, radius: 10 };
    const outOfRange: SpatialEntity = { id: 'far', x: 300, y: 0, radius: 10 };

    grid.rebuild([inFront, behind, flank, outOfRange]);

    const hits = grid.queryCone(0, 0, 1, 0, 200, Math.PI / 4);
    const ids = hits.map((h) => h.id);

    expect(ids).toContain('front');
    expect(ids).not.toContain('behind');
    expect(ids).not.toContain('flank');
    expect(ids).not.toContain('far');
  });
});
