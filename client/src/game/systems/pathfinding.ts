export interface GridPoint {
  x: number;
  y: number;
}

const DIRS: readonly GridPoint[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

/**
 * Lightweight A* pathfinding over the isometric tile grid.
 */
export function findPath(
  start: GridPoint,
  goal: GridPoint,
  gridSize: number,
  blocked: Set<string>,
  maxIterations = 400,
): GridPoint[] {
  const key = (p: GridPoint): string => `${p.x},${p.y}`;
  const heuristic = (a: GridPoint, b: GridPoint): number =>
    Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

  const open: GridPoint[] = [start];
  const openSet = new Set<string>([key(start)]);
  const cameFrom = new Map<string, GridPoint>();
  const gScore = new Map<string, number>([[key(start), 0]]);
  const fScore = new Map<string, number>([[key(start), heuristic(start, goal)]]);

  let iterations = 0;
  while (open.length > 0 && iterations++ < maxIterations) {
    let bestIdx = 0;
    let bestF = fScore.get(key(open[0])) ?? Infinity;
    for (let i = 1; i < open.length; i++) {
      const f = fScore.get(key(open[i])) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        bestIdx = i;
      }
    }
    const current = open.splice(bestIdx, 1)[0];
    const currentKey = key(current);
    openSet.delete(currentKey);

    if (current.x === goal.x && current.y === goal.y) {
      const path: GridPoint[] = [current];
      let k = currentKey;
      while (cameFrom.has(k)) {
        const prev = cameFrom.get(k)!;
        path.unshift(prev);
        k = key(prev);
      }
      return path;
    }

    for (const dir of DIRS) {
      const next: GridPoint = { x: current.x + dir.x, y: current.y + dir.y };
      if (next.x < 0 || next.y < 0 || next.x >= gridSize || next.y >= gridSize) continue;
      const nk = key(next);
      if (blocked.has(nk) && !(next.x === goal.x && next.y === goal.y)) continue;

      const tentativeG = (gScore.get(currentKey) ?? Infinity) + 1;
      if (tentativeG < (gScore.get(nk) ?? Infinity)) {
        cameFrom.set(nk, current);
        gScore.set(nk, tentativeG);
        fScore.set(nk, tentativeG + heuristic(next, goal));
        if (!openSet.has(nk)) {
          open.push(next);
          openSet.add(nk);
        }
      }
    }
  }
  return [];
}
