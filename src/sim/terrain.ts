import { SIM_CONFIG } from "./config.ts";
import { Rng, clamp } from "./prng.ts";
import { TileKind, WorldState } from "./types.ts";

export function tileIndex(cols: number, col: number, row: number): number {
  return row * cols + col;
}

export function worldToTile(
  world: Pick<WorldState, "tileSize" | "cols" | "rows">,
  x: number,
  y: number,
): { col: number; row: number } {
  const col = clamp(Math.floor(x / world.tileSize), 0, world.cols - 1);
  const row = clamp(Math.floor(y / world.tileSize), 0, world.rows - 1);
  return { col, row };
}

export function tileCenter(
  tileSize: number,
  col: number,
  row: number,
): { x: number; y: number } {
  return {
    x: (col + 0.5) * tileSize,
    y: (row + 0.5) * tileSize,
  };
}

export function getTile(
  world: Pick<WorldState, "cols" | "rows" | "tiles">,
  col: number,
  row: number,
): TileKind {
  if (col < 0 || row < 0 || col >= world.cols || row >= world.rows) {
    return "water";
  }
  return world.tiles[tileIndex(world.cols, col, row)];
}

export function isWaterTile(
  world: Pick<WorldState, "cols" | "rows" | "tiles">,
  col: number,
  row: number,
): boolean {
  return getTile(world, col, row) === "water";
}

export function isWaterAtWorld(
  world: Pick<WorldState, "cols" | "rows" | "tileSize" | "tiles">,
  x: number,
  y: number,
): boolean {
  if (
    x < 0 ||
    y < 0 ||
    x >= world.cols * world.tileSize ||
    y >= world.rows * world.tileSize
  ) {
    return true;
  }
  const { col, row } = worldToTile(world, x, y);
  return isWaterTile(world, col, row);
}

/**
 * Generates an organic grassy valley with soft meadow patches and 3 freshwater ponds.
 */
export function generateTerrain(
  cols: number,
  rows: number,
  rng: Rng,
): TileKind[] {
  const tiles: TileKind[] = new Array(cols * rows).fill("grass");

  // Scatter soft meadow clearings
  const meadowCount = 10;
  const meadows: Array<{ cx: number; cy: number; rx: number; ry: number }> = [];
  for (let i = 0; i < meadowCount; i++) {
    meadows.push({
      cx: rng.range(3, cols - 4),
      cy: rng.range(3, rows - 4),
      rx: rng.range(2.8, 5.5),
      ry: rng.range(2.2, 4.5),
    });
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      for (const m of meadows) {
        const dx = (c - m.cx) / m.rx;
        const dy = (r - m.cy) / m.ry;
        if (dx * dx + dy * dy + rng.range(-0.15, 0.15) < 1.0) {
          tiles[tileIndex(cols, c, r)] = "meadow";
          break;
        }
      }
    }
  }

  // Place 3 well-spaced freshwater ponds so life always has access to water
  const pondZones = [
    { cx: cols * 0.27 + rng.range(-3, 3), cy: rows * 0.34 + rng.range(-2, 2), r: rng.range(2.6, 3.4) },
    { cx: cols * 0.68 + rng.range(-3, 3), cy: rows * 0.56 + rng.range(-2, 2), r: rng.range(2.8, 3.6) },
    { cx: cols * 0.48 + rng.range(-3, 3), cy: rows * 0.78 + rng.range(-2, 2), r: rng.range(2.0, 2.7) },
  ];

  for (const pond of pondZones) {
    // Give each pond a slightly organic dual-lobe silhouette
    const lobeOffsetX = rng.range(-1.4, 1.4);
    const lobeOffsetY = rng.range(-1.0, 1.0);
    for (let r = 2; r < rows - 2; r++) {
      for (let c = 2; c < cols - 2; c++) {
        const d1 = Math.hypot(c - pond.cx, r - pond.cy);
        const d2 = Math.hypot(
          c - (pond.cx + lobeOffsetX),
          r - (pond.cy + lobeOffsetY),
        );
        const dist = Math.min(d1, d2 * 1.12);
        if (dist <= pond.r + rng.range(-0.35, 0.35)) {
          tiles[tileIndex(cols, c, r)] = "water";
        }
      }
    }
  }

  return tiles;
}

/**
 * Checks whether an in-bounds land tile has at least one in-bounds adjacent water tile.
 */
export function isShoreTile(
  world: Pick<WorldState, "cols" | "rows" | "tiles">,
  col: number,
  row: number,
): boolean {
  if (isWaterTile(world, col, row)) return false;
  const check = (c: number, r: number) =>
    c >= 0 && r >= 0 && c < world.cols && r < world.rows && isWaterTile(world, c, r);
  return (
    check(col + 1, row) ||
    check(col - 1, row) ||
    check(col, row + 1) ||
    check(col, row - 1)
  );
}

/**
 * Finds the nearest shoreline land spot (adjacent to water) so creatures can walk up and drink.
 */
export function findNearestDrinkSpot(
  world: Pick<WorldState, "cols" | "rows" | "tileSize" | "tiles">,
  x: number,
  y: number,
  maxTileRadius: number = SIM_CONFIG.WATER_SENSE_TILES,
): { x: number; y: number } | null {
  const origin = worldToTile(world, x, y);
  let bestDistSq = Infinity;
  let bestSpot: { x: number; y: number } | null = null;

  const minC = Math.max(0, origin.col - maxTileRadius);
  const maxC = Math.min(world.cols - 1, origin.col + maxTileRadius);
  const minR = Math.max(0, origin.row - maxTileRadius);
  const maxR = Math.min(world.rows - 1, origin.row + maxTileRadius);

  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      if (!isShoreTile(world, c, r)) continue;
      // Pick a point on the edge slightly closer to the water for natural drinking posture
      let waterDx = 0;
      let waterDy = 0;
      if (isWaterTile(world, c + 1, r)) waterDx += 1;
      if (isWaterTile(world, c - 1, r)) waterDx -= 1;
      if (isWaterTile(world, c, r + 1)) waterDy += 1;
      if (isWaterTile(world, c, r - 1)) waterDy -= 1;

      const center = tileCenter(world.tileSize, c, r);
      const spotX = center.x + waterDx * (world.tileSize * 0.24);
      const spotY = center.y + waterDy * (world.tileSize * 0.24);
      const distSq = (spotX - x) ** 2 + (spotY - y) ** 2;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestSpot = { x: spotX, y: spotY };
      }
    }
  }

  return bestSpot;
}

/**
 * Finds the nearest walkable land position to a given world coordinate.
 */
export function findNearestLandPoint(
  world: Pick<WorldState, "cols" | "rows" | "tileSize" | "tiles">,
  x: number,
  y: number,
): { x: number; y: number } {
  if (!isWaterAtWorld(world, x, y)) return { x, y };
  const origin = worldToTile(world, x, y);

  for (let radius = 1; radius < Math.max(world.cols, world.rows); radius++) {
    let best: { x: number; y: number } | null = null;
    let bestDistSq = Infinity;
    for (let dr = -radius; dr <= radius; dr++) {
      for (let dc = -radius; dc <= radius; dc++) {
        if (Math.abs(dr) !== radius && Math.abs(dc) !== radius) continue;
        const c = origin.col + dc;
        const r = origin.row + dr;
        if (c < 0 || r < 0 || c >= world.cols || r >= world.rows) continue;
        if (!isWaterTile(world, c, r)) {
          const p = tileCenter(world.tileSize, c, r);
          const dSq = (p.x - x) ** 2 + (p.y - y) ** 2;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            best = p;
          }
        }
      }
    }
    if (best) return best;
  }

  return tileCenter(world.tileSize, Math.floor(world.cols / 2), Math.floor(world.rows / 2));
}

/**
 * Paints a small water source onto the terrain grid.
 */
export function paintWaterAtWorld(
  world: WorldState,
  x: number,
  y: number,
  radiusTiles = 1.1,
): boolean {
  const { col, row } = worldToTile(world, x, y);
  let changed = false;
  const rCeil = Math.ceil(radiusTiles);

  for (let dr = -rCeil; dr <= rCeil; dr++) {
    for (let dc = -rCeil; dc <= rCeil; dc++) {
      const c = col + dc;
      const r = row + dr;
      if (c <= 0 || r <= 0 || c >= world.cols - 1 || r >= world.rows - 1) continue;
      if (Math.hypot(dc, dr) <= radiusTiles) {
        const idx = tileIndex(world.cols, c, r);
        if (world.tiles[idx] !== "water") {
          world.tiles[idx] = "water";
          changed = true;
        }
      }
    }
  }

  if (changed) {
    // Gently relocate any creatures or food items that ended up in newly formed water
    for (const creature of world.creatures) {
      if (!creature.alive) continue;
      if (isWaterAtWorld(world, creature.x, creature.y)) {
        const dry = findNearestLandPoint(world, creature.x, creature.y);
        creature.x = dry.x;
        creature.y = dry.y;
      }
    }
    world.foods = world.foods.filter((f) => !isWaterAtWorld(world, f.x, f.y));
  }

  return changed;
}
