import { SIM_CONFIG } from "./config.ts";
import { Rng, clamp } from "./prng.ts";
import { CreatureTraits } from "./types.ts";

/**
 * Generates initial random traits for first-generation or divinely spawned beings.
 */
export function createFounderTraits(rng: Rng): CreatureTraits {
  const baseLifespan = SIM_CONFIG.BASE_LIFESPAN_DAYS * SIM_CONFIG.DAY_SECONDS;
  return {
    speedGene: clamp(1 + rng.gaussian() * 0.08, 0.82, 1.2),
    sizeGene: clamp(1 + rng.gaussian() * 0.07, 0.85, 1.18),
    curiosity: clamp(rng.range(0.3, 0.75), 0.15, 0.92),
    maxAgeSeconds: clamp(
      baseLifespan * (1 + rng.gaussian() * 0.1),
      baseLifespan * 0.75,
      baseLifespan * 1.35,
    ),
    hue: Math.floor(rng.range(20, 340)),
    saturation: Math.floor(rng.range(52, 76)),
  };
}

function wrapHue(hue: number): number {
  const m = hue % 360;
  return m < 0 ? m + 360 : m;
}

function blendHue(h1: number, h2: number): number {
  // Interpolate along the shorter arc on the color wheel
  let diff = h2 - h1;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return wrapHue(h1 + diff * 0.5);
}

/**
 * Blends two parents' traits with small random variations to lay the groundwork
 * for heredity and future natural selection.
 */
export function inheritTraits(
  parentA: CreatureTraits,
  parentB: CreatureTraits,
  rng: Rng,
): CreatureTraits {
  const baseLifespan = SIM_CONFIG.BASE_LIFESPAN_DAYS * SIM_CONFIG.DAY_SECONDS;
  const pickMix = (a: number, b: number) => {
    const w = rng.range(0.3, 0.7);
    return a * w + b * (1 - w);
  };

  const speedGene = clamp(
    pickMix(parentA.speedGene, parentB.speedGene) + rng.gaussian() * 0.04,
    0.72,
    1.35,
  );
  const sizeGene = clamp(
    pickMix(parentA.sizeGene, parentB.sizeGene) + rng.gaussian() * 0.04,
    0.75,
    1.3,
  );
  const curiosity = clamp(
    pickMix(parentA.curiosity, parentB.curiosity) + rng.gaussian() * 0.06,
    0.1,
    0.95,
  );
  const maxAgeSeconds = clamp(
    pickMix(parentA.maxAgeSeconds, parentB.maxAgeSeconds) +
      rng.gaussian() * (baseLifespan * 0.06),
    baseLifespan * 0.65,
    baseLifespan * 1.5,
  );
  const hue = Math.round(
    wrapHue(blendHue(parentA.hue, parentB.hue) + rng.gaussian() * 14),
  );
  const saturation = Math.round(
    clamp(
      pickMix(parentA.saturation, parentB.saturation) + rng.gaussian() * 4,
      40,
      85,
    ),
  );

  return {
    speedGene,
    sizeGene,
    curiosity,
    maxAgeSeconds,
    hue,
    saturation,
  };
}
