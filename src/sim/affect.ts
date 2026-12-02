import { SIM_CONFIG } from "./config.ts";
import { addJournalEntry, reinforceMemory } from "./memory.ts";
import { clamp } from "./prng.ts";
import { computeSocialAffectDelta } from "./social.ts";
import { AffectState, Creature, CreatureAffect, WorldState } from "./types.ts";
import { getCreatureShelterStatus, isWeatherEnabled } from "./weather.ts";

export function createInitialAffect(): CreatureAffect {
  return {
    comfort: SIM_CONFIG.AFFECT_COMFORT_INITIAL,
    stress: SIM_CONFIG.AFFECT_STRESS_INITIAL,
    wasDistressed: false,
    distressLoggedAt: -999,
  };
}

export function getAffectState(affect: CreatureAffect): AffectState {
  if (
    affect.stress >= SIM_CONFIG.AFFECT_DISTRESS_HIGH ||
    affect.stress - affect.comfort >= 32
  ) {
    return "Distressed";
  }
  if (affect.stress >= 35 || affect.stress > affect.comfort + 8) {
    return "Uneasy";
  }
  if (affect.comfort >= 66 && affect.stress <= 26) {
    return "Content";
  }
  return "Calm";
}

/**
 * Gradually updates comfort and stress in response to actual physical needs,
 * activities, divine care, and restorative surroundings.
 */
export function updateCreatureAffect(
  world: WorldState,
  creature: Creature,
  simTimeSeconds: number,
  dt: number,
): void {
  const affect = creature.affect;
  let comfortDelta = 0;
  let stressDelta = 0;

  // Hunger and thirst distress
  if (creature.hunger >= 75) {
    const severity = (creature.hunger - 75) / 25;
    stressDelta += (1.2 + severity * 1.8) * dt;
    comfortDelta -= (1.1 + severity * 1.4) * dt;
  } else if (creature.hunger < 38) {
    comfortDelta += 0.55 * dt;
    stressDelta -= 0.45 * dt;
  }

  if (creature.thirst >= 75) {
    const severity = (creature.thirst - 75) / 25;
    stressDelta += (1.4 + severity * 2.0) * dt;
    comfortDelta -= (1.2 + severity * 1.5) * dt;
  } else if (creature.thirst < 38) {
    comfortDelta += 0.45 * dt;
    stressDelta -= 0.4 * dt;
  }

  // Exhaustion and health
  if (creature.energy <= 18) {
    stressDelta += 1.0 * dt;
    comfortDelta -= 1.0 * dt;
  }
  if (creature.health < 55) {
    stressDelta += 1.5 * dt;
    comfortDelta -= 1.2 * dt;
  }

  // Positive restorative activities
  if (creature.activity === "Eating") {
    comfortDelta += 2.6 * dt;
    stressDelta -= 2.2 * dt;
  } else if (creature.activity === "Drinking") {
    comfortDelta += 2.4 * dt;
    stressDelta -= 2.2 * dt;
  } else if (creature.activity === "Resting") {
    comfortDelta += 2.1 * dt;
    stressDelta -= 1.9 * dt;
  } else if (creature.activity === "Bonding") {
    comfortDelta += 3.0 * dt;
    stressDelta -= 2.0 * dt;
  }

  // Divine healing warmth
  if (creature.blessedGlowTimer > 0) {
    comfortDelta += 4.5 * dt;
    stressDelta -= 5.0 * dt;
  }

  // Bounded social comfort & separation/witnessed distress contribution
  const socialDelta = computeSocialAffectDelta(world, creature);
  comfortDelta += socialDelta.comfortPerSec * dt;
  stressDelta += socialDelta.stressPerSec * dt;

  // Mild cozy comfort boost when resting near an active stocked hearth
  if (
    creature.activity === "Resting" ||
    creature.activity === "Resting near companion" ||
    creature.activity === "Sheltering"
  ) {
    const nearHearth = world.hearths.some(
      (h) =>
        h.storedFood.length > 0 &&
        Math.hypot(h.x - creature.x, h.y - creature.y) <=
          SIM_CONFIG.HEARTH_RADIUS * 1.4,
    );
    if (nearHearth) {
      comfortDelta += 0.5 * dt;
      stressDelta -= 0.4 * dt;
    }
  }

  // Phase 4: Weather exposure & hearth warmth shelter
  if (isWeatherEnabled(world) && world.weather) {
    const shelter = getCreatureShelterStatus(world, creature);
    const exposure = 1 - shelter.protection;
    if (world.weather.kind === "ColdSnap") {
      if (exposure > 0.05) {
        stressDelta += SIM_CONFIG.WEATHER_COLD_EXPOSURE_STRESS * exposure * dt;
        comfortDelta -= SIM_CONFIG.WEATHER_COLD_EXPOSURE_STRESS * 0.8 * exposure * dt;
      }
      if (shelter.source === "hearth") {
        comfortDelta += SIM_CONFIG.HEARTH_WARMTH_COMFORT_BONUS * dt;
        stressDelta -= SIM_CONFIG.HEARTH_WARMTH_COMFORT_BONUS * 0.7 * dt;
      }
    } else if (world.weather.kind === "Rain") {
      if (exposure > 0.05) {
        stressDelta += SIM_CONFIG.WEATHER_RAIN_EXPOSURE_STRESS * exposure * dt;
      }
      if (shelter.source === "hearth") {
        comfortDelta += SIM_CONFIG.HEARTH_WARMTH_COMFORT_BONUS * 0.5 * dt;
      }
    }
  }

  // Gentle baseline relaxation when all physical needs are mild
  if (
    creature.hunger < 55 &&
    creature.thirst < 55 &&
    creature.energy > 35 &&
    creature.health > 75
  ) {
    stressDelta -= 0.7 * dt;
    // Slowly drift comfort toward a calm resting equilibrium (~65)
    comfortDelta += (65 - affect.comfort) * 0.03 * dt;
  }

  affect.comfort = clamp(affect.comfort + comfortDelta, 0, 100);
  affect.stress = clamp(affect.stress + stressDelta, 0, 100);

  // Track entering and recovering from significant distress
  if (affect.stress >= SIM_CONFIG.AFFECT_DISTRESS_HIGH && !affect.wasDistressed) {
    affect.wasDistressed = true;
    if (simTimeSeconds - affect.distressLoggedAt >= 45) {
      affect.distressLoggedAt = simTimeSeconds;
      const cause =
        creature.thirst >= 75
          ? "thirst"
          : creature.hunger >= 75
          ? "hunger"
          : "exhaustion";
      addJournalEntry(
        creature,
        simTimeSeconds,
        "distress",
        `Experienced severe distress from ${cause}.`,
      );
      reinforceMemory(
        creature,
        "distress",
        creature.x,
        creature.y,
        simTimeSeconds,
        0.38,
      );
    }
  } else if (
    affect.wasDistressed &&
    affect.stress <= SIM_CONFIG.AFFECT_RECOVER_LOW
  ) {
    affect.wasDistressed = false;
    addJournalEntry(
      creature,
      simTimeSeconds,
      "recovery",
      "Recovered calm and comfort after hardship.",
    );
    reinforceMemory(
      creature,
      "restorative",
      creature.x,
      creature.y,
      simTimeSeconds,
      0.34,
    );
  }
}
