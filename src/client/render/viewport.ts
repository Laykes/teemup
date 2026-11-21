export interface ViewportBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function isCircleInViewport(
  x: number,
  y: number,
  radius: number,
  viewport: ViewportBounds | undefined,
  padding = 0
): boolean {
  if (!viewport) return true;
  const r = radius + padding;
  return (
    x + r >= viewport.minX &&
    x - r <= viewport.maxX &&
    y + r >= viewport.minY &&
    y - r <= viewport.maxY
  );
}

export function isSegmentInViewport(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  viewport: ViewportBounds | undefined,
  padding = 0
): boolean {
  if (!viewport) return true;
  const segMinX = (x1 < x2 ? x1 : x2) - padding;
  const segMaxX = (x1 > x2 ? x1 : x2) + padding;
  const segMinY = (y1 < y2 ? y1 : y2) - padding;
  const segMaxY = (y1 > y2 ? y1 : y2) + padding;
  return (
    segMaxX >= viewport.minX &&
    segMinX <= viewport.maxX &&
    segMaxY >= viewport.minY &&
    segMinY <= viewport.maxY
  );
}

/** O(1) removal for unordered active particle/FX arrays. */
export function swapRemoveAt<T>(arr: T[], index: number): void {
  const last = arr.length - 1;
  if (index !== last) {
    arr[index] = arr[last];
  }
  arr.pop();
}
