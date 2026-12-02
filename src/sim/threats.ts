import { SIM_CONFIG } from "./config.ts";
import {
  ensureDivineState,
  spendDivinePower,
  triggerMiracleAwe,
} from "./divine.ts";
import { getHearthStatus } from "./hearth.ts";
import { addJournalEntry } from "./memory.ts";
import { Rng, clamp } from "./prng.ts";
import { findNearestLandPoint, isWaterAtWorld } from "./terrain.ts";
import {
  Creature,
  Predator,
  VisualEffectEvent,
  WorldState,
} from "./types.ts";
import { devSetWeather, getCurrentSeason } from "./weather.ts";
import { ensureSanctuary, getSanctuaryBonuses } from "./sanctuary.ts";

const HEARTH_DETERRENCE_RADIUS = SIM_CONFIG.HEARTH_SHELTER_RADIUS * 1.45;
const CREATURE_FLEE_RADIUS = 115;
const STALKER_BITE_RADIUS = 18;
const STALKER_SPEED = 46;

function logThreatEvent(
  world: WorldState,
  message: string,
  category: "ecology" | "divine" = "ecology",
): void {
  world.events.unshift({
    id: `evt_${world.nextEntityId++}`,
    timeSeconds: world.simTimeSeconds,
    category,
    message,
  });
  if (world.events.length > 80) world.events.length = 80;
}

/**
 * Checks whether a point is protected by the firelight of an active Hearth.
 */
export function isProtectedByHearthfire(
  world: WorldState,
  x: number,
  y: number,
): boolean {
  const bonuses = getSanctuaryBonuses(world);
  const hearthRadius = HEARTH_DETERRENCE_RADIUS * bonuses.deterrenceRadiusBonus;
  for (const h of world.hearths) {
    if (getHearthStatus(world, h) === "Abandoned") continue;
    if (Math.hypot(h.x - x, h.y - y) <= hearthRadius) {
      return true;
    }
  }
  if (bonuses.sanctuaryProtectionRadius > 0) {
    const s = ensureSanctuary(world);
    if (Math.hypot(s.x - x, s.y - y) <= bonuses.sanctuaryProtectionRadius) {
      return true;
    }
  }
  return false;
}

/**
 * Spawns a Wild Stalker on a dry tile near the valley perimeter.
 */
export function spawnStalker(world: WorldState, rng: Rng): Predator | null {
  ensureDivineState(world);
  const worldW = world.cols * world.tileSize;
  const worldH = world.rows * world.tileSize;

  // Pick a random perimeter edge
  const edge = Math.floor(rng.next() * 4);
  let rx = world.tileSize * 2;
  let ry = world.tileSize * 2;
  if (edge === 0) {
    rx = rng.range(world.tileSize * 2, worldW - world.tileSize * 2);
    ry = world.tileSize * 2;
  } else if (edge === 1) {
    rx = rng.range(world.tileSize * 2, worldW - world.tileSize * 2);
    ry = worldH - world.tileSize * 2;
  } else if (edge === 2) {
    rx = world.tileSize * 2;
    ry = rng.range(world.tileSize * 2, worldH - world.tileSize * 2);
  } else {
    rx = worldW - world.tileSize * 2;
    ry = rng.range(world.tileSize * 2, worldH - world.tileSize * 2);
  }

  const land = findNearestLandPoint(world, rx, ry);
  if (!land) return null;

  const stalker: Predator = {
    id: `pred_${world.nextEntityId++}`,
    x: land.x,
    y: land.y,
    vx: 0,
    vy: 0,
    facing: rng.range(0, Math.PI * 2),
    health: 100,
    energy: 100,
    ageSeconds: 0,
    maxAgeSeconds: 110, // roams for ~1.8 days then leaves the valley
    targetCreatureId: null,
    state: "prowling",
  };

  world.predators!.push(stalker);
  logThreatEvent(
    world,
    "A Wild Stalker prowls into the valley! Hearths repel it, or Smite (8) it.",
  );
  return stalker;
}

/**
 * Updates active Stalkers, triggers fleeing behavior on nearby creatures,
 * and handles periodic natural Stalker arrivals.
 */
export function updatePredators(
  world: WorldState,
  dt: number,
  rng: Rng,
  fx: VisualEffectEvent[],
): void {
  ensureDivineState(world);
  const predators = world.predators!;
  const worldW = world.cols * world.tileSize;
  const worldH = world.rows * world.tileSize;

  // Periodic natural Stalker arrival when population is healthy
  world.predatorSpawnCooldown = Math.max(0, (world.predatorSpawnCooldown ?? 45) - dt);
  const living = world.creatures.filter((c) => c.alive);
  if (
    predators.length === 0 &&
    living.length >= 5 &&
    world.predatorSpawnCooldown <= 0
  ) {
    const season = getCurrentSeason(world);
    const chance = season === "Winter" || season === "Autumn" ? 0.004 : 0.0018;
    if (rng.next() < chance) {
      spawnStalker(world, rng);
      world.predatorSpawnCooldown = 140;
    }
  }

  // Update each Stalker
  for (let i = predators.length - 1; i >= 0; i--) {
    const p = predators[i];
    p.ageSeconds += dt;
    if (p.health <= 0 || p.ageSeconds >= p.maxAgeSeconds) {
      predators.splice(i, 1);
      continue;
    }

    // 1. Repel from active Hearth firelight
    let repelledByHearth = false;
    for (const h of world.hearths) {
      if (getHearthStatus(world, h) === "Abandoned") continue;
      const dx = p.x - h.x;
      const dy = p.y - h.y;
      const dist = Math.hypot(dx, dy);
      if (dist < HEARTH_DETERRENCE_RADIUS) {
        const nx = dist > 0.01 ? dx / dist : 1;
        const ny = dist > 0.01 ? dy / dist : 0;
        p.vx = nx * STALKER_SPEED * 1.15;
        p.vy = ny * STALKER_SPEED * 1.15;
        p.state = "fleeing";
        repelledByHearth = true;
        break;
      }
    }

    // 2. Otherwise stalk nearest unprotected creature
    if (!repelledByHearth) {
      let prey: Creature | null = null;
      let bestDist = 240;
      for (const c of living) {
        if (isProtectedByHearthfire(world, c.x, c.y)) continue;
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < bestDist) {
          bestDist = d;
          prey = c;
        }
      }

      if (prey) {
        p.state = "stalking";
        p.targetCreatureId = prey.id;
        const dx = prey.x - p.x;
        const dy = prey.y - p.y;
        const dist = Math.hypot(dx, dy) || 1;
        p.vx = (dx / dist) * STALKER_SPEED;
        p.vy = (dy / dist) * STALKER_SPEED;

        // Bite if in range
        if (dist <= STALKER_BITE_RADIUS) {
          prey.health = clamp(prey.health - 18, 0, 100);
          prey.affect.stress = clamp(prey.affect.stress + 25, 0, 100);
          addJournalEntry(
            prey,
            world.simTimeSeconds,
            "danger",
            "Wounded by a Wild Stalker!",
          );
          fx.push({ kind: "death", x: prey.x, y: prey.y, hue: 350 });
          // Stalker retreats briefly after striking
          p.vx = -(dx / dist) * STALKER_SPEED * 1.4;
          p.vy = -(dy / dist) * STALKER_SPEED * 1.4;
          p.state = "fleeing";
          p.ageSeconds += 22; // leaves sooner after feeding/striking
        }
      } else {
        p.state = "prowling";
        p.targetCreatureId = null;
        if (rng.next() < 0.03) {
          const angle = p.facing + rng.range(-1.1, 1.1);
          p.vx = Math.cos(angle) * STALKER_SPEED * 0.65;
          p.vy = Math.sin(angle) * STALKER_SPEED * 0.65;
        }
      }
    }

    // Move Stalker on dry land
    const nextX = clamp(p.x + p.vx * dt, world.tileSize, worldW - world.tileSize);
    const nextY = clamp(p.y + p.vy * dt, world.tileSize, worldH - world.tileSize);
    if (!isWaterAtWorld(world, nextX, nextY)) {
      p.x = nextX;
      p.y = nextY;
    } else {
      p.vx = -p.vx;
      p.vy = -p.vy;
    }
    if (Math.hypot(p.vx, p.vy) > 1) {
      p.facing = Math.atan2(p.vy, p.vx);
    }

    // 3. Nearby creatures notice the Stalker and flee!
    for (const c of living) {
      const dx = c.x - p.x;
      const dy = c.y - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist < CREATURE_FLEE_RADIUS && !isProtectedByHearthfire(world, c.x, c.y)) {
        const nx = dist > 0.01 ? dx / dist : 1;
        const ny = dist > 0.01 ? dy / dist : 0;
        const fleeSpeed = 48 * c.traits.speedGene * 1.25;
        const fxX = clamp(c.x + nx * fleeSpeed * dt, world.tileSize, worldW - world.tileSize);
        const fxY = clamp(c.y + ny * fleeSpeed * dt, world.tileSize, worldH - world.tileSize);
        if (!isWaterAtWorld(world, fxX, fxY)) {
          c.x = fxX;
          c.y = fxY;
          c.facing = Math.atan2(ny, nx);
        }
        c.activity = "Fleeing danger";
        c.motivation = "Escaping a Wild Stalker!";
        c.affect.stress = clamp(c.affect.stress + 12 * dt, 0, 100);
      }
    }
  }
}

/**
 * Divine Power (8): Lightning Smite — banishes Stalkers within 115px and inspires Awe.
 */
export function divineSmite(
  world: WorldState,
  x: number,
  y: number,
  fx: VisualEffectEvent[],
): { ok: boolean; banished: number; reason?: string } {
  ensureDivineState(world);
  if (!spendDivinePower(world, "smite")) {
    return { ok: false, banished: 0, reason: "Not enough Devotion (needs 10✦)." };
  }

  fx.push({ kind: "smite", x, y, hue: 52 });

  const predators = world.predators!;
  let banished = 0;
  for (let i = predators.length - 1; i >= 0; i--) {
    const p = predators[i];
    if (Math.hypot(p.x - x, p.y - y) <= 115) {
      predators.splice(i, 1);
      banished += 1;
    }
  }

  if (banished > 0) {
    const witnesses = triggerMiracleAwe(
      world,
      x,
      y,
      240,
      "divine lightning banishing a Stalker",
      6,
      fx,
    );
    logThreatEvent(
      world,
      `Divine lightning banished ${banished} Stalker${banished > 1 ? "s" : ""}! (${witnesses} witnessed in awe)`,
      "divine",
    );
  } else {
    triggerMiracleAwe(world, x, y, 160, "a thunderous bolt from the sky", 2, fx);
    logThreatEvent(world, "A bolt of divine lightning struck the valley.", "divine");
  }

  return { ok: true, banished };
}

/**
 * Divine Power (7): Summon Rain — brings soothing rain, accelerates berry growth, and inspires Awe.
 */
export function divineSummonRain(
  world: WorldState,
  x: number,
  y: number,
  fx: VisualEffectEvent[],
): { ok: boolean; reason?: string } {
  ensureDivineState(world);
  if (!spendDivinePower(world, "rain")) {
    return { ok: false, reason: "Not enough Devotion (needs 12✦)." };
  }

  devSetWeather(world, "Rain");
  fx.push({ kind: "rain", x, y, hue: 205 });

  const witnesses = triggerMiracleAwe(
    world,
    x,
    y,
    240,
    "a sudden blessing of gentle rain",
    3,
    fx,
  );
  logThreatEvent(
    world,
    `You summoned a blessing of Rain! (${witnesses} beings felt awe)`,
    "divine",
  );
  return { ok: true };
}
