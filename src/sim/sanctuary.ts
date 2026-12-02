import { getLifeStage } from "./behavior.ts";
import { Rng, clamp } from "./prng.ts";
import { findNearestLandPoint, isWaterAtWorld } from "./terrain.ts";
import {
  SanctuaryState,
  VisualEffectEvent,
  WorldState,
} from "./types.ts";

export const SANCTUARY_STAGES = [
  { stage: 0, name: "Foundation", required: 5 },
  { stage: 1, name: "Stone Cairn", required: 14 },
  { stage: 2, name: "Glowing Shrine", required: 28 },
  { stage: 3, name: "Valley Beacon", required: 48 },
  { stage: 4, name: "Great Sanctuary", required: 48 },
] as const;

export function getSanctuaryStageName(stage: number): string {
  const idx = clamp(Math.floor(stage), 0, SANCTUARY_STAGES.length - 1);
  return SANCTUARY_STAGES[idx].name;
}

export function getSanctuaryNextRequirement(stage: number): number {
  const idx = clamp(Math.floor(stage), 0, SANCTUARY_STAGES.length - 1);
  return SANCTUARY_STAGES[idx].required;
}

export function ensureSanctuary(world: WorldState): SanctuaryState {
  if (world.sanctuary) return world.sanctuary;

  const cx = world.cols * world.tileSize * 0.5;
  const cy = world.rows * world.tileSize * 0.5;
  const land = findNearestLandPoint(world, cx, cy) ?? { x: cx, y: cy };

  world.sanctuary = {
    x: land.x,
    y: land.y,
    stage: 0,
    progress: 0,
    totalContributions: 0,
  };
  return world.sanctuary;
}

export interface SanctuaryBonuses {
  devotionPerSec: number;
  fertilityMultiplier: number;
  deterrenceRadiusBonus: number;
  sanctuaryProtectionRadius: number;
}

/**
 * Real gameplay bonuses unlocked by each Sanctuary stage.
 */
export function getSanctuaryBonuses(world: WorldState): SanctuaryBonuses {
  const s = ensureSanctuary(world);
  switch (s.stage) {
    case 1: // Stone Cairn
      return {
        devotionPerSec: 0.04,
        fertilityMultiplier: 1.0,
        deterrenceRadiusBonus: 1.35,
        sanctuaryProtectionRadius: 110,
      };
    case 2: // Glowing Shrine
      return {
        devotionPerSec: 0.08,
        fertilityMultiplier: 1.25,
        deterrenceRadiusBonus: 1.45,
        sanctuaryProtectionRadius: 150,
      };
    case 3: // Valley Beacon
      return {
        devotionPerSec: 0.14,
        fertilityMultiplier: 1.35,
        deterrenceRadiusBonus: 1.6,
        sanctuaryProtectionRadius: 210,
      };
    case 4: // Great Sanctuary
      return {
        devotionPerSec: 0.22,
        fertilityMultiplier: 1.5,
        deterrenceRadiusBonus: 1.8,
        sanctuaryProtectionRadius: 290,
      };
    default:
      return {
        devotionPerSec: 0,
        fertilityMultiplier: 1.0,
        deterrenceRadiusBonus: 1.0,
        sanctuaryProtectionRadius: 0,
      };
  }
}

/**
 * Contributes 1 unit of building progress to the Sanctuary, upgrading its stage when reached.
 */
export function contributeToSanctuary(
  world: WorldState,
  contributorName: string,
  fx: VisualEffectEvent[],
): boolean {
  const s = ensureSanctuary(world);
  if (s.stage >= 4) return false;

  s.progress += 1;
  s.totalContributions += 1;
  fx.push({ kind: "deposit", x: s.x, y: s.y, hue: 46 });

  const req = getSanctuaryNextRequirement(s.stage);
  if (s.progress >= req) {
    s.stage += 1;
    const newName = getSanctuaryStageName(s.stage);
    fx.push({ kind: "hearth", x: s.x, y: s.y, hue: 48 });
    world.events.unshift({
      id: `evt_${world.nextEntityId++}`,
      timeSeconds: world.simTimeSeconds,
      category: "milestone",
      message:
        s.stage === 4
          ? `${contributorName} completed the Great Sanctuary! The valley is forever blessed.`
          : `${contributorName} helped raise the Sanctuary to ${newName}!`,
    });
    if (world.events.length > 80) world.events.length = 80;
    return true;
  }

  return false;
}

/**
 * Autonomous collective purpose: well-fed, rested adults periodically travel to
 * the Sanctuary to build it up stage by stage.
 */
export function updateSanctuaryBuilding(
  world: WorldState,
  dt: number,
  rng: Rng,
  fx: VisualEffectEvent[],
): void {
  const s = ensureSanctuary(world);
  if (s.stage >= 4) return;

  const worldW = world.cols * world.tileSize;
  const worldH = world.rows * world.tileSize;

  for (const c of world.creatures) {
    if (!c.alive) continue;
    if (c.activity === "Fleeing danger") continue;

    // Abort building if urgent survival needs arise
    if (c.activity === "Building sanctuary") {
      if (c.hunger > 68 || c.thirst > 68 || c.energy < 24 || c.health < 45) {
        c.activity = "Wandering";
        continue;
      }

      const dx = s.x - c.x;
      const dy = s.y - c.y;
      const dist = Math.hypot(dx, dy);

      if (dist <= 26) {
        // Contribute work to the Sanctuary!
        contributeToSanctuary(world, c.name, fx);
        c.energy = clamp(c.energy - 12, 0, 100);
        c.hunger = clamp(c.hunger + 6, 0, 100);
        c.affect.comfort = clamp(c.affect.comfort + 8, 0, 100);
        c.activity = "Wandering";
        c.targetX = null;
        c.targetY = null;
      } else {
        const speed = 44 * c.traits.speedGene;
        const nx = dx / dist;
        const ny = dy / dist;
        const nextX = clamp(c.x + nx * speed * dt, world.tileSize, worldW - world.tileSize);
        const nextY = clamp(c.y + ny * speed * dt, world.tileSize, worldH - world.tileSize);
        if (!isWaterAtWorld(world, nextX, nextY)) {
          c.x = nextX;
          c.y = nextY;
          c.facing = Math.atan2(ny, nx);
        }
      }
      continue;
    }

    // Well-fed, rested Adults/Elders occasionally decide to build the Sanctuary
    const stage = getLifeStage(c);
    if (
      (stage === "Adult" || stage === "Elder") &&
      c.activity === "Wandering" &&
      !c.carriedFood &&
      c.hunger < 45 &&
      c.thirst < 45 &&
      c.energy > 50 &&
      c.health > 65 &&
      rng.next() < 0.015 * dt * 10
    ) {
      c.activity = "Building sanctuary";
      c.motivation = `Building the ${getSanctuaryStageName(s.stage)}`;
      c.targetX = s.x;
      c.targetY = s.y;
    }
  }
}
