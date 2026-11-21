import { describe, expect, it } from 'vitest';
import {
  encodeSpatialCellKey,
  SpatialHash,
} from '../src/server/spatial/spatialHash.js';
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

  it('handles negative, origin-straddling, and very large coordinates without cell-key collisions', () => {
    // Verify numeric key encoder produces unique safe integers across negative, boundary, and huge cells
    const sampleCoords = [
      -1000000, -50000, -16385, -16384, -100, -2, -1, 0, 1, 2, 100, 16383,
      16384, 50000, 1000000,
    ];
    const seenKeys = new Set<number>();
    for (const cx of sampleCoords) {
      for (const cy of sampleCoords) {
        const key = encodeSpatialCellKey(cx, cy);
        expect(Number.isSafeInteger(key)).toBe(true);
        expect(seenKeys.has(key)).toBe(false);
        seenKeys.add(key);
      }
    }

    const grid = new SpatialHash<SpatialEntity>(128);
    const entities: SpatialEntity[] = [
      { id: 'neg_arena', x: -3190, y: -3190, radius: 22 },
      { id: 'neg_origin', x: -12, y: -8, radius: 20 },
      { id: 'pos_origin', x: 10, y: 14, radius: 20 },
      { id: 'huge_pos', x: 3_500_000, y: 4_200_000, radius: 30 },
      { id: 'huge_neg', x: -3_500_000, y: -4_200_000, radius: 30 },
      { id: 'huge_mixed', x: -3_500_000, y: 4_200_000, radius: 30 },
    ];
    grid.rebuild(entities);

    expect(grid.queryRadius(-3180, -3180, 40).map((e) => e.id)).toEqual([
      'neg_arena',
    ]);
    expect(
      grid
        .queryRadius(0, 0, 35)
        .map((e) => e.id)
        .sort()
    ).toEqual(['neg_origin', 'pos_origin']);
    expect(
      grid.queryRadius(3_500_010, 4_200_010, 50).map((e) => e.id)
    ).toEqual(['huge_pos']);
    expect(
      grid.queryRadius(-3_500_010, -4_200_010, 50).map((e) => e.id)
    ).toEqual(['huge_neg']);
    expect(
      grid.queryRadius(-3_500_005, 4_200_005, 50).map((e) => e.id)
    ).toEqual(['huge_mixed']);
  });

  it('supports re-entrant forEachInRadius queries and fast high-volume rebuild/query throughput', () => {
    const grid = new SpatialHash<SpatialEntity>(128);
    const entities: SpatialEntity[] = [];
    for (let i = 0; i < 120; i++) {
      const angle = (i / 120) * Math.PI * 2;
      const r = 100 + (i % 15) * 180;
      entities.push({
        id: `e_${i}`,
        x: Math.cos(angle) * r,
        y: Math.sin(angle) * r,
        radius: 22,
      });
    }

    grid.rebuild(entities);

    // Re-entrant traversal: inner query inside outer visitor must not corrupt outer deduplication
    const outerSeen: string[] = [];
    let nestedHits = 0;
    grid.forEachInRadius(0, 0, 500, (outer) => {
      outerSeen.push(outer.id);
      grid.forEachInRadius(outer.x, outer.y, 180, () => {
        nestedHits++;
      });
    });
    expect(new Set(outerSeen).size).toBe(outerSeen.length);
    expect(outerSeen.length).toBeGreaterThan(0);
    expect(nestedHits).toBeGreaterThanOrEqual(outerSeen.length);

    // Performance smoke check: 200 rebuilds + 2000 radius queries stay well below 250ms
    const scratch: SpatialEntity[] = [];
    const start = performance.now();
    for (let iter = 0; iter < 200; iter++) {
      grid.rebuild(entities);
      for (let q = 0; q < 10; q++) {
        grid.queryRadius(
          (q - 5) * 400,
          (q - 5) * 300,
          450,
          scratch
        );
      }
    }
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(250);
  });
});
