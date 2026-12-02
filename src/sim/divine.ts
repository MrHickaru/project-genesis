import { getAffectState } from "./affect.ts";
import { getHearthStatus } from "./hearth.ts";
import { addJournalEntry } from "./memory.ts";
import { clamp } from "./prng.ts";
import { getBandForHearth } from "./roles.ts";
import { getSanctuaryBonuses } from "./sanctuary.ts";
import {
  Creature,
  DivineTool,
  VisualEffectEvent,
  WorldEra,
  WorldState,
} from "./types.ts";

const lastAweTimeByCreature = new WeakMap<Creature, number>();
const AWE_COOLDOWN_SECONDS = 25;

export const DIVINE_COSTS: Record<DivineTool, number> = {
  inspect: 0,
  food: 4,
  tree: 6,
  water: 8,
  spawn: 15,
  heal: 8,
  rain: 12,
  smite: 10,
};

export const INITIAL_DEVOTION = 45;
export const MAX_DEVOTION = 150;

export function ensureDivineState(world: WorldState): void {
  if (world.devotion === undefined) world.devotion = INITIAL_DEVOTION;
  if (world.totalDevotionEarned === undefined) world.totalDevotionEarned = INITIAL_DEVOTION;
  if (world.miraclesWitnessed === undefined) world.miraclesWitnessed = 0;
  if (world.predators === undefined) world.predators = [];
  if (world.predatorSpawnCooldown === undefined) world.predatorSpawnCooldown = 45;
}

export function getDevotion(world: WorldState): number {
  ensureDivineState(world);
  return world.devotion!;
}

export function canAffordDivinePower(world: WorldState, tool: DivineTool): boolean {
  ensureDivineState(world);
  if (world.infiniteDevotion) return true;
  return world.devotion! >= DIVINE_COSTS[tool];
}

export function spendDivinePower(world: WorldState, tool: DivineTool): boolean {
  ensureDivineState(world);
  const cost = DIVINE_COSTS[tool];
  if (cost <= 0 || world.infiniteDevotion) return true;
  if (world.devotion! < cost) return false;
  world.devotion = Math.max(0, world.devotion! - cost);
  return true;
}

export function addDevotion(world: WorldState, amount: number): void {
  ensureDivineState(world);
  if (amount <= 0) return;
  world.devotion = clamp(world.devotion! + amount, 0, MAX_DEVOTION);
  world.totalDevotionEarned = (world.totalDevotionEarned ?? 0) + amount;
}

/**
 * Passive Devotion trickle: Content/Calm beings and thriving Hearths generate faith over time.
 */
export function updateDivineEconomy(world: WorldState, dt: number): void {
  ensureDivineState(world);

  let ratePerSec = 0.02; // gentle baseline trickle so player is never soft-locked
  for (const c of world.creatures) {
    if (!c.alive) continue;
    const affect = getAffectState(c.affect);
    if (affect === "Content") ratePerSec += 0.02;
    else if (affect === "Calm") ratePerSec += 0.008;
  }

  for (const h of world.hearths) {
    if (getHearthStatus(world, h) === "Active") {
      ratePerSec += 0.03;
      if (getBandForHearth(world, h)) {
        ratePerSec += 0.02;
      }
    }
  }

  ratePerSec += getSanctuaryBonuses(world).devotionPerSec;

  addDevotion(world, ratePerSec * dt);
}

/**
 * Nearby creatures witness a divine miracle, feel Awe (comfort boost + journal entry),
 * and generate a burst of Devotion.
 */
export function triggerMiracleAwe(
  world: WorldState,
  x: number,
  y: number,
  radius: number,
  miracleLabel: string,
  devotionBonusPerWitness: number,
  fx: VisualEffectEvent[],
): number {
  ensureDivineState(world);
  let witnesses = 0;

  for (const c of world.creatures) {
    if (!c.alive) continue;
    const d = Math.hypot(c.x - x, c.y - y);
    if (d <= radius) {
      const lastAwe = lastAweTimeByCreature.get(c) ?? -999;
      if (world.simTimeSeconds - lastAwe < AWE_COOLDOWN_SECONDS) continue;
      lastAweTimeByCreature.set(c, world.simTimeSeconds);

      witnesses += 1;
      c.affect.comfort = clamp(c.affect.comfort + 14, 0, 100);
      c.affect.stress = clamp(c.affect.stress - 12, 0, 100);
      addJournalEntry(
        c,
        world.simTimeSeconds,
        "miracle",
        `Witnessed ${miracleLabel} in awe`,
      );
      fx.push({ kind: "awe", x: c.x, y: c.y, hue: 46 });
    }
  }

  if (witnesses > 0) {
    world.miraclesWitnessed = (world.miraclesWitnessed ?? 0) + 1;
    const gained = Math.min(10, witnesses * devotionBonusPerWitness);
    addDevotion(world, gained);
  }

  return witnesses;
}

/**
 * Computes the valley's current World Era from organic milestones.
 */
export function getWorldEra(world: WorldState): WorldEra {
  ensureDivineState(world);
  const activeHearths = world.hearths.filter(
    (h) => getHearthStatus(world, h) !== "Abandoned",
  );
  const hasBand = activeHearths.some((h) => getBandForHearth(world, h) !== null);

  if (
    hasBand &&
    ((world.miraclesWitnessed ?? 0) >= 3 || (world.totalDevotionEarned ?? 0) >= 140)
  ) {
    return "Age of Devotion";
  }
  if (world.highestGeneration >= 2 && hasBand) {
    return "Age of Kin";
  }
  if (activeHearths.length > 0) {
    return "Age of Hearths";
  }
  return "Age of Awakening";
}
