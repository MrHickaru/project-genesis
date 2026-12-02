import { SIM_CONFIG } from "./config.ts";
import { EcologicalPhase, WorldState } from "./types.ts";

export function isResourceRhythmEnabled(world: WorldState): boolean {
  return world.flags?.enableResourceRhythm ?? SIM_CONFIG.ENABLE_RESOURCE_RHYTHM;
}

/**
 * Computes normalized cycle phase in [0, 1), starting at 0 (fertile peak).
 */
export function getEcologicalCyclePhase(world: WorldState): number {
  const cycle = Math.max(1, SIM_CONFIG.RHYTHM_CYCLE_SECONDS);
  const elapsed = world.simTimeSeconds - (world.rhythmEpoch ?? 0);
  const mod = ((elapsed % cycle) + cycle) % cycle;
  return mod / cycle;
}

/**
 * Deterministic continuous natural berry-production multiplier.
 * Starts at RHYTHM_FERTILE_PEAK (phase = 0) and dips smoothly to RHYTHM_LEAN_FLOOR (phase = 0.5).
 */
export function getFertilityMultiplier(world: WorldState): number {
  if (!isResourceRhythmEnabled(world)) return 1.0;

  const phase = getEcologicalCyclePhase(world);
  const peak = SIM_CONFIG.RHYTHM_FERTILE_PEAK;
  const floor = SIM_CONFIG.RHYTHM_LEAN_FLOOR;
  const midpoint = (peak + floor) * 0.5;
  const amplitude = (peak - floor) * 0.5;

  return midpoint + amplitude * Math.cos(2 * Math.PI * phase);
}

/**
 * Descriptive phase label derived smoothly from the continuous cycle.
 */
export function getEcologicalPhase(world: WorldState): EcologicalPhase {
  if (!isResourceRhythmEnabled(world)) return "Fertile";

  const phase = getEcologicalCyclePhase(world);
  if (phase < 0.2 || phase >= 0.85) return "Fertile";
  if (phase < 0.4) return "Declining";
  if (phase < 0.65) return "Lean";
  return "Recovering";
}
