import { SPATIAL_CELL_SIZE } from '../../shared/config.js';
import type { SpatialEntity } from '../../shared/types.js';

const SMI_COORD_MIN = -16384;
const SMI_COORD_MAX = 16383;
const SMI_BIAS = 16384;

const LARGE_BIAS = 0x1000000; // 2^24 = 16,777,216
const LARGE_STRIDE = 0x2000000; // 2^25 = 33,554,432
const LARGE_KEY_OFFSET = 0x40000000; // 2^30 (strictly above 30-bit SMI fast-path range)

/**
 * Collision-free numeric cell key encoding:
 * - Fast path for normal coordinates [-16384..16383] stays within 30-bit non-negative SMI [0..2^30-1].
 * - Large-coordinate path maps [-2^24..2^24-1] bijectively into [2^30..2^50+2^30) (< Number.MAX_SAFE_INTEGER).
 */
export function encodeSpatialCellKey(cx: number, cy: number): number {
  if (
    cx >= SMI_COORD_MIN &&
    cx <= SMI_COORD_MAX &&
    cy >= SMI_COORD_MIN &&
    cy <= SMI_COORD_MAX
  ) {
    return ((cx + SMI_BIAS) << 15) | (cy + SMI_BIAS);
  }
  return LARGE_KEY_OFFSET + (cx + LARGE_BIAS) * LARGE_STRIDE + (cy + LARGE_BIAS);
}

export class SpatialHash<T extends SpatialEntity> {
  public readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly grid = new Map<number, T[]>();
  private readonly bucketPool: T[][] = [];
  private readonly visitedPool: Set<string>[] = [];

  constructor(cellSize: number = SPATIAL_CELL_SIZE) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
  }

  public clear(): void {
    for (const bucket of this.grid.values()) {
      bucket.length = 0;
      this.bucketPool.push(bucket);
    }
    this.grid.clear();
  }

  public insert(entity: T): void {
    const inv = this.invCellSize;
    const minCx = Math.floor((entity.x - entity.radius) * inv);
    const maxCx = Math.floor((entity.x + entity.radius) * inv);
    const minCy = Math.floor((entity.y - entity.radius) * inv);
    const maxCy = Math.floor((entity.y + entity.radius) * inv);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const key = encodeSpatialCellKey(cx, cy);
        let list = this.grid.get(key);
        if (!list) {
          list = this.bucketPool.pop() ?? [];
          this.grid.set(key, list);
        }
        list.push(entity);
      }
    }
  }

  public rebuild(entities: Iterable<T>): void {
    this.clear();
    for (const entity of entities) {
      this.insert(entity);
    }
  }

  /**
   * Zero-allocation radius traversal. Re-entrancy safe via pooled visited Sets.
   */
  public forEachInRadius(
    x: number,
    y: number,
    radius: number,
    visitor: (entity: T) => void
  ): void {
    if (radius < 0 || this.grid.size === 0) return;

    const inv = this.invCellSize;
    const minCx = Math.floor((x - radius) * inv);
    const maxCx = Math.floor((x + radius) * inv);
    const minCy = Math.floor((y - radius) * inv);
    const maxCy = Math.floor((y + radius) * inv);

    // Single-cell fast path: an entity appears at most once per cell, no visited Set needed.
    if (minCx === maxCx && minCy === maxCy) {
      const cell = this.grid.get(encodeSpatialCellKey(minCx, minCy));
      if (!cell) return;
      for (let i = 0; i < cell.length; i++) {
        const entity = cell[i];
        const dx = entity.x - x;
        const dy = entity.y - y;
        const maxR = radius + entity.radius;
        if (dx * dx + dy * dy <= maxR * maxR) {
          visitor(entity);
        }
      }
      return;
    }

    const visited = this.visitedPool.pop() ?? new Set<string>();
    try {
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cy = minCy; cy <= maxCy; cy++) {
          const cell = this.grid.get(encodeSpatialCellKey(cx, cy));
          if (!cell) continue;

          for (let i = 0; i < cell.length; i++) {
            const entity = cell[i];
            if (visited.has(entity.id)) continue;
            visited.add(entity.id);

            const dx = entity.x - x;
            const dy = entity.y - y;
            const maxR = radius + entity.radius;
            if (dx * dx + dy * dy <= maxR * maxR) {
              visitor(entity);
            }
          }
        }
      }
    } finally {
      visited.clear();
      this.visitedPool.push(visited);
    }
  }

  public queryRadius(x: number, y: number, radius: number, out?: T[]): T[] {
    const results = out ?? [];
    if (out) {
      out.length = 0;
    }
    this.forEachInRadius(x, y, radius, (entity) => {
      results.push(entity);
    });
    return results;
  }

  public queryCone(
    x: number,
    y: number,
    dirX: number,
    dirY: number,
    range: number,
    halfAngleRad: number
  ): T[] {
    let normDirX = dirX;
    let normDirY = dirY;
    const len = Math.hypot(normDirX, normDirY);
    if (len > 1e-6) {
      normDirX /= len;
      normDirY /= len;
    } else {
      normDirX = 1;
      normDirY = 0;
    }

    const results: T[] = [];
    this.forEachInRadius(x, y, range, (entity) => {
      const dx = entity.x - x;
      const dy = entity.y - y;
      const dist = Math.hypot(dx, dy);

      if (dist <= entity.radius || dist < 1e-6) {
        results.push(entity);
        return;
      }

      const dot = (dx / dist) * normDirX + (dy / dist) * normDirY;
      const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
      const angularRadius = Math.asin(Math.min(1, entity.radius / dist));

      if (angle <= halfAngleRad + angularRadius) {
        results.push(entity);
      }
    });

    return results;
  }
}
