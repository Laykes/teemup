import { SPATIAL_CELL_SIZE } from '../../shared/config.js';
import type { SpatialEntity } from '../../shared/types.js';

export class SpatialHash<T extends SpatialEntity> {
  public readonly cellSize: number;
  private readonly grid = new Map<string, T[]>();

  constructor(cellSize: number = SPATIAL_CELL_SIZE) {
    this.cellSize = cellSize;
  }

  public clear(): void {
    this.grid.clear();
  }

  public insert(entity: T): void {
    const minCx = Math.floor((entity.x - entity.radius) / this.cellSize);
    const maxCx = Math.floor((entity.x + entity.radius) / this.cellSize);
    const minCy = Math.floor((entity.y - entity.radius) / this.cellSize);
    const maxCy = Math.floor((entity.y + entity.radius) / this.cellSize);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const key = `${cx},${cy}`;
        let list = this.grid.get(key);
        if (!list) {
          list = [];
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

  public queryRadius(x: number, y: number, radius: number): T[] {
    const minCx = Math.floor((x - radius) / this.cellSize);
    const maxCx = Math.floor((x + radius) / this.cellSize);
    const minCy = Math.floor((y - radius) / this.cellSize);
    const maxCy = Math.floor((y + radius) / this.cellSize);

    const visited = new Set<string>();
    const results: T[] = [];

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const cell = this.grid.get(`${cx},${cy}`);
        if (!cell) continue;

        for (const entity of cell) {
          if (visited.has(entity.id)) continue;
          visited.add(entity.id);

          const dx = entity.x - x;
          const dy = entity.y - y;
          const maxR = radius + entity.radius;
          if (dx * dx + dy * dy <= maxR * maxR) {
            results.push(entity);
          }
        }
      }
    }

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
    const candidates = this.queryRadius(x, y, range);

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

    for (const entity of candidates) {
      const dx = entity.x - x;
      const dy = entity.y - y;
      const dist = Math.hypot(dx, dy);

      if (dist <= entity.radius || dist < 1e-6) {
        results.push(entity);
        continue;
      }

      const dot = (dx / dist) * normDirX + (dy / dist) * normDirY;
      const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
      const angularRadius = Math.asin(Math.min(1, entity.radius / dist));

      if (angle <= halfAngleRad + angularRadius) {
        results.push(entity);
      }
    }

    return results;
  }
}
