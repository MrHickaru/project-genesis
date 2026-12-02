import { SIM_CONFIG } from "./config.ts";
import { getEcologicalCyclePhase } from "./ecology.ts";
import { Rng, clamp } from "./prng.ts";
import {
  Creature,
  Hearth,
  Season,
  WeatherKind,
  WeatherState,
  WorldState,
} from "./types.ts";

export function isWeatherEnabled(world: WorldState): boolean {
  return world.flags?.enableWeather ?? SIM_CONFIG.ENABLE_WEATHER;
}

/**
 * Derives the current season deterministically from the ecological cycle phase [0, 1).
 * 0.00..0.25 Spring | 0.25..0.50 Summer | 0.50..0.75 Autumn | 0.75..1.00 Winter
 */
export function getCurrentSeason(world: WorldState): Season {
  const phase = getEcologicalCyclePhase(world);
  if (phase < 0.25) return "Spring";
  if (phase < 0.5) return "Summer";
  if (phase < 0.75) return "Autumn";
  return "Winter";
}

/**
 * Baseline ambient temperature (°C) for a given season and weather state.
 */
export function computeAmbientTemperature(
  season: Season,
  weather: WeatherKind,
): number {
  let base = 18;
  switch (season) {
    case "Spring":
      base = 17;
      break;
    case "Summer":
      base = 25;
      break;
    case "Autumn":
      base = 13;
      break;
    case "Winter":
      base = 5;
      break;
  }

  switch (weather) {
    case "Rain":
      base -= 3;
      break;
    case "DrySpell":
      base += 5;
      break;
    case "ColdSnap":
      base -= 6;
      break;
    case "Clear":
      break;
  }

  return clamp(base, -4, 34);
}

export function createInitialWeather(season: Season = "Spring"): WeatherState {
  return {
    kind: "Clear",
    intensity: 0,
    remainingSeconds: SIM_CONFIG.WEATHER_MIN_DURATION_SECONDS,
    temperatureC: computeAmbientTemperature(season, "Clear"),
  };
}

function pickNextWeather(season: Season, current: WeatherKind, rng: Rng): WeatherKind {
  const roll = rng.next();
  // Bias toward Clear after harsh weather so the ecosystem always gets breathers
  if (current !== "Clear" && roll < 0.55) {
    return "Clear";
  }

  switch (season) {
    case "Spring":
      if (roll < 0.55) return "Clear";
      return "Rain";
    case "Summer":
      if (roll < 0.52) return "Clear";
      if (roll < 0.82) return "DrySpell";
      return "Rain";
    case "Autumn":
      if (roll < 0.45) return "Clear";
      if (roll < 0.85) return "Rain";
      return "ColdSnap";
    case "Winter":
      if (roll < 0.42) return "Clear";
      if (roll < 0.82) return "ColdSnap";
      return "Rain";
  }
}

/**
 * Advances weather timers and transitions deterministically.
 * Returns true if the weather kind changed on this tick.
 */
export function updateWeather(
  world: WorldState,
  dt: number,
  rng: Rng,
): boolean {
  const season = getCurrentSeason(world);
  if (!world.weather) {
    world.weather = createInitialWeather(season);
  }

  if (!isWeatherEnabled(world)) {
    world.weather.kind = "Clear";
    world.weather.intensity = 0;
    world.weather.temperatureC = computeAmbientTemperature(season, "Clear");
    return false;
  }

  let changed = false;
  world.weather.remainingSeconds -= dt;
  if (world.weather.remainingSeconds <= 0) {
    const nextKind = pickNextWeather(season, world.weather.kind, rng);
    changed = nextKind !== world.weather.kind;
    world.weather.kind = nextKind;
    world.weather.remainingSeconds = rng.range(
      SIM_CONFIG.WEATHER_MIN_DURATION_SECONDS,
      SIM_CONFIG.WEATHER_MAX_DURATION_SECONDS,
    );
  }

  // Smoothly approach target intensity and temperature
  const targetIntensity = world.weather.kind === "Clear" ? 0 : 1;
  const blend = clamp(dt * 0.35, 0, 1);
  world.weather.intensity += (targetIntensity - world.weather.intensity) * blend;

  const targetTemp = computeAmbientTemperature(season, world.weather.kind);
  world.weather.temperatureC += (targetTemp - world.weather.temperatureC) * clamp(dt * 0.2, 0, 1);

  return changed;
}

/**
 * Weather multiplier applied to natural tree berry growth alongside ecological fertility.
 */
export function getWeatherFertilityMultiplier(world: WorldState): number {
  if (!isWeatherEnabled(world) || !world.weather) return 1.0;
  switch (world.weather.kind) {
    case "Rain":
      return SIM_CONFIG.WEATHER_RAIN_FERTILITY_MULT;
    case "DrySpell":
      return SIM_CONFIG.WEATHER_DRY_FERTILITY_MULT;
    case "ColdSnap":
      return SIM_CONFIG.WEATHER_COLD_FERTILITY_MULT;
    default:
      return 1.0;
  }
}

export interface ShelterStatus {
  sheltered: boolean;
  source: "hearth" | "tree" | "none";
  hearth: Hearth | null;
  /** 0 (exposed) to 1 (full shelter) */
  protection: number;
}

/**
 * Checks whether a creature is currently sheltered by a nearby hearth or tree canopy.
 */
export function getCreatureShelterStatus(
  world: WorldState,
  creature: Creature,
): ShelterStatus {
  // 1. Check hearths first (strongest warmth & shelter)
  let bestHearth: Hearth | null = null;
  let bestHearthDist = Infinity;
  for (const hearth of world.hearths) {
    const d = Math.hypot(hearth.x - creature.x, hearth.y - creature.y);
    if (d <= SIM_CONFIG.HEARTH_SHELTER_RADIUS && d < bestHearthDist) {
      bestHearthDist = d;
      bestHearth = hearth;
    }
  }
  if (bestHearth) {
    return {
      sheltered: true,
      source: "hearth",
      hearth: bestHearth,
      protection: SIM_CONFIG.HEARTH_SHELTER_PROTECTION,
    };
  }

  // 2. Check tree canopy (partial shelter from rain/cold)
  for (const tree of world.trees) {
    const d = Math.hypot(tree.x - creature.x, tree.y - creature.y);
    if (d <= SIM_CONFIG.TREE_SHELTER_RADIUS) {
      return {
        sheltered: true,
        source: "tree",
        hearth: null,
        protection: SIM_CONFIG.TREE_SHELTER_PROTECTION,
      };
    }
  }

  return { sheltered: false, source: "none", hearth: null, protection: 0 };
}

/**
 * Returns whether the current weather is harsh enough that creatures should consider sheltering.
 */
export function isHarshWeather(world: WorldState): boolean {
  if (!isWeatherEnabled(world) || !world.weather) return false;
  return world.weather.kind === "ColdSnap" || world.weather.kind === "Rain";
}

const SEASON_TARGET_PHASE: Record<Season, number> = {
  Spring: 0.05,
  Summer: 0.30,
  Autumn: 0.55,
  Winter: 0.80,
};

/**
 * Dev tool: shifts the ecological cycle epoch so the world enters the chosen season
 * without altering simulation age (`simTimeSeconds`).
 */
export function devSetSeason(world: WorldState, season: Season): void {
  const cycle = Math.max(1, SIM_CONFIG.RHYTHM_CYCLE_SECONDS);
  const targetPhase = SEASON_TARGET_PHASE[season];
  world.rhythmEpoch = world.simTimeSeconds - targetPhase * cycle;
  if (!world.weather) {
    world.weather = createInitialWeather(season);
  } else {
    world.weather.temperatureC = computeAmbientTemperature(season, world.weather.kind);
  }
}

/**
 * Dev tool: immediately sets the active weather kind and resets its duration timer.
 */
export function devSetWeather(world: WorldState, kind: WeatherKind): void {
  const season = getCurrentSeason(world);
  if (!world.weather) {
    world.weather = createInitialWeather(season);
  }
  world.weather.kind = kind;
  world.weather.intensity = kind === "Clear" ? 0 : 1;
  world.weather.remainingSeconds = SIM_CONFIG.WEATHER_MAX_DURATION_SECONDS;
  world.weather.temperatureC = computeAmbientTemperature(season, kind);
}
