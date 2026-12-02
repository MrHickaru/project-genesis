import { getAffectState, updateCreatureAffect } from "./affect.ts";
import { SIM_CONFIG } from "./config.ts";
import {
  claimFoodResource,
  consumeCarriedFood,
  consumeHearthFood,
  createHearthWithCarriedFood,
  depositCarriedFoodToHearth,
  dropCarriedFood,
  getAvailableHearthSlots,
  isFoodClaimedByOther,
  isValidHearthFormationSpot,
  pickupGroundFood,
  releaseCreatureClaimsAndReservations,
  reserveHearthDeposit,
  updateHearthAssociation,
} from "./hearth.ts";
import {
  addJournalEntry,
  decayCreatureMemories,
  getDistressRepulsionAngle,
  markMemoryDepleted,
  reinforceMemory,
  selectBestMemory,
} from "./memory.ts";
import { Rng, clamp } from "./prng.ts";
import { getDevelopmentalProgress, getSocialBond } from "./social.ts";
import { findNearestDrinkSpot, isWaterAtWorld } from "./terrain.ts";
import { Creature, FoodItem, Hearth, LifeStage, WorldState } from "./types.ts";
import {
  getCreatureShelterStatus,
  isHarshWeather,
  isWeatherEnabled,
} from "./weather.ts";
import { getDynamicHearthReserveTarget } from "./roles.ts";

export function getLifeStage(creature: Creature): LifeStage {
  const ageDays = creature.ageSeconds / SIM_CONFIG.DAY_SECONDS;
  if (ageDays < SIM_CONFIG.ADULT_AGE_DAYS) return "Young";
  if (
    creature.ageSeconds >=
    creature.traits.maxAgeSeconds * SIM_CONFIG.ELDER_AGE_RATIO
  ) {
    return "Elder";
  }
  return "Adult";
}

export function isEligibleForReproduction(
  creature: Creature,
  livingCount: number,
): boolean {
  if (!creature.alive) return false;
  if (livingCount >= SIM_CONFIG.HARD_POPULATION_CAP) return false;

  const ageDays = creature.ageSeconds / SIM_CONFIG.DAY_SECONDS;
  if (ageDays < SIM_CONFIG.ADULT_AGE_DAYS) return false;
  if (creature.ageSeconds > creature.traits.maxAgeSeconds * 0.88) return false;
  if (creature.reproductionCooldown > 0) return false;

  return (
    creature.health >= SIM_CONFIG.REPRODUCE_MIN_HEALTH &&
    creature.hunger <= SIM_CONFIG.REPRODUCE_MAX_HUNGER &&
    creature.thirst <= SIM_CONFIG.REPRODUCE_MAX_THIRST &&
    creature.energy >= SIM_CONFIG.REPRODUCE_MIN_ENERGY
  );
}

function findNearestFood(
  world: WorldState,
  x: number,
  y: number,
  radius: number,
): FoodItem | null {
  let best: FoodItem | null = null;
  let bestDistSq = radius * radius;
  for (const food of world.foods) {
    const dSq = (food.x - x) ** 2 + (food.y - y) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = food;
    }
  }
  return best;
}

function findNearestMate(
  world: WorldState,
  self: Creature,
  livingCount: number,
): Creature | null {
  let best: Creature | null = null;
  let bestDistSq = SIM_CONFIG.MATE_SEARCH_RADIUS ** 2;
  for (const other of world.creatures) {
    if (other.id === self.id || !other.alive) continue;
    if (!isEligibleForReproduction(other, livingCount)) continue;
    const dSq = (other.x - self.x) ** 2 + (other.y - self.y) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = other;
    }
  }
  return best;
}

function moveToward(
  world: WorldState,
  creature: Creature,
  tx: number,
  ty: number,
  dt: number,
  speedScale = 1,
): number {
  const dx = tx - creature.x;
  const dy = ty - creature.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-3) {
    creature.vx = 0;
    creature.vy = 0;
    return 0;
  }

  const stageFactor =
    getLifeStage(creature) === "Young"
      ? 0.85
      : getLifeStage(creature) === "Elder"
      ? 0.82
      : 1.0;

  const speed =
    SIM_CONFIG.CREATURE_BASE_SPEED *
    creature.traits.speedGene *
    stageFactor *
    speedScale;

  const step = Math.min(dist, speed * dt);
  const nx = dx / dist;
  const ny = dy / dist;

  const worldWidth = world.cols * world.tileSize;
  const worldHeight = world.rows * world.tileSize;
  const margin = 12;

  const candX = clamp(creature.x + nx * step, margin, worldWidth - margin);
  const candY = clamp(creature.y + ny * step, margin, worldHeight - margin);

  const lookDist = Math.min(dist, Math.max(step, 10));
  const lookX = clamp(creature.x + nx * lookDist, margin, worldWidth - margin);
  const lookY = clamp(creature.y + ny * lookDist, margin, worldHeight - margin);

  if (
    !isWaterAtWorld(world, candX, candY) &&
    (dist <= 12 || !isWaterAtWorld(world, lookX, lookY))
  ) {
    creature.x = candX;
    creature.y = candY;
    creature.vx = nx * speed;
    creature.vy = ny * speed;
    creature.facing = Math.atan2(ny, nx);
  } else {
    // Steer smoothly around water shorelines using facing momentum so creatures
    // follow the bank around corners instead of oscillating in local pockets.
    const baseAngle = Math.atan2(ny, nx);
    const candidates = [0.45, -0.45, 0.9, -0.9, 1.35, -1.35, 1.8, -1.8, 2.3, -2.3];

    let bestAngle: number | null = null;
    let bestScore = -Infinity;

    for (const offset of candidates) {
      const ang = baseAngle + offset;
      const lx = clamp(creature.x + Math.cos(ang) * lookDist, margin, worldWidth - margin);
      const ly = clamp(creature.y + Math.sin(ang) * lookDist, margin, worldHeight - margin);
      const sx = clamp(creature.x + Math.cos(ang) * step, margin, worldWidth - margin);
      const sy = clamp(creature.y + Math.sin(ang) * step, margin, worldHeight - margin);
      if (isWaterAtWorld(world, sx, sy) || isWaterAtWorld(world, lx, ly)) continue;

      // Combine target alignment with facing momentum to stay consistent around bends
      const targetAlign = Math.cos(ang - baseAngle);
      const momentumAlign = Math.cos(ang - creature.facing);
      const score = momentumAlign * 0.68 + targetAlign * 0.32;
      if (score > bestScore) {
        bestScore = score;
        bestAngle = ang;
      }
    }

    if (bestAngle !== null) {
      creature.x = clamp(creature.x + Math.cos(bestAngle) * step, margin, worldWidth - margin);
      creature.y = clamp(creature.y + Math.sin(bestAngle) * step, margin, worldHeight - margin);
      creature.vx = Math.cos(bestAngle) * speed;
      creature.vy = Math.sin(bestAngle) * speed;
      creature.facing = bestAngle;
    } else {
      creature.vx = 0;
      creature.vy = 0;
      creature.wanderAngle += 1.5;
      creature.wanderTimer = 0.6;
      creature.targetX = null;
      creature.targetY = null;
    }
  }

  return Math.hypot(tx - creature.x, ty - creature.y);
}

function pickExplorationPoint(
  world: WorldState,
  creature: Creature,
  rng: Rng,
): { x: number; y: number } {
  const worldW = world.cols * world.tileSize;
  const worldH = world.rows * world.tileSize;
  const affectState = getAffectState(creature.affect);

  const curiosityBoost =
    affectState === "Content" ? 1.2 : affectState === "Distressed" ? 0.72 : 1.0;

  const turnSpread = (0.7 + creature.traits.curiosity * 1.4) * curiosityBoost;
  creature.wanderAngle += rng.range(-turnSpread, turnSpread);

  // Distressed or uneasy creatures steer away from remembered places of hardship
  const repulsion = getDistressRepulsionAngle(creature);
  if (repulsion && (affectState === "Uneasy" || affectState === "Distressed" || rng.next() < 0.45)) {
    creature.wanderAngle =
      Math.atan2(repulsion.y, repulsion.x) + rng.range(-0.5, 0.5);
  }

  // Gentle inward pull near map edges
  if (
    creature.x < 90 ||
    creature.x > worldW - 90 ||
    creature.y < 90 ||
    creature.y > worldH - 90
  ) {
    creature.wanderAngle =
      Math.atan2(worldH * 0.5 - creature.y, worldW * 0.5 - creature.x) +
      rng.range(-0.5, 0.5);
  }

  const roamDist = (70 + creature.traits.curiosity * 125) * curiosityBoost;
  const candX = clamp(
    creature.x + Math.cos(creature.wanderAngle) * roamDist,
    24,
    worldW - 24,
  );
  const candY = clamp(
    creature.y + Math.sin(creature.wanderAngle) * roamDist,
    24,
    worldH - 24,
  );

  if (!isWaterAtWorld(world, candX, candY)) {
    return { x: candX, y: candY };
  }

  creature.wanderAngle += rng.range(1.2, 2.5);
  return { x: creature.x, y: creature.y };
}

export interface BehaviorTickHooks {
  onConsumeFood: (foodId: string, creature: Creature) => FoodItem | null;
  onObservedConsumption: (
    demonstrator: Creature,
    category: "food" | "water",
    x: number,
    y: number,
  ) => void;
  onReproduce: (parentA: Creature, parentB: Creature) => void;
  onPickupFood: (creature: Creature, x: number, y: number) => void;
  onHearthDeposit: (creature: Creature, hearth: Hearth) => void;
  onHearthCreated: (creature: Creature, hearth: Hearth) => void;
}

export function getWorkMetabolicMultipliers(
  world: WorldState,
  creature: Creature,
): { hunger: number; thirst: number; energy: number } {
  const enabled =
    world.flags?.enableWorkMetabolicCosts ?? SIM_CONFIG.ENABLE_WORK_METABOLIC_COSTS;
  if (!enabled) return { hunger: 1, thirst: 1, energy: 1 };

  if (creature.carriedFood !== null || creature.activity === "Carrying food to hearth") {
    return {
      hunger: SIM_CONFIG.CARRY_HUNGER_MULTIPLIER,
      thirst: SIM_CONFIG.CARRY_THIRST_MULTIPLIER,
      energy: SIM_CONFIG.CARRY_ENERGY_MULTIPLIER,
    };
  }
  if (creature.activity === "Seeking surplus food") {
    return {
      hunger: SIM_CONFIG.GATHER_HUNGER_MULTIPLIER,
      thirst: SIM_CONFIG.GATHER_THIRST_MULTIPLIER,
      energy: SIM_CONFIG.GATHER_ENERGY_MULTIPLIER,
    };
  }
  return { hunger: 1, thirst: 1, energy: 1 };
}

function abortProvisioning(
  world: WorldState,
  creature: Creature,
  dropBerry = true,
): void {
  releaseCreatureClaimsAndReservations(world, creature.id);
  creature.provisioningTask = null;
  if (dropBerry && creature.carriedFood !== null) {
    dropCarriedFood(world, creature);
  }
  if (
    creature.activity === "Seeking surplus food" ||
    creature.activity === "Carrying food to hearth"
  ) {
    creature.activity = "Wandering";
  }
}

function findNearestStockedHearth(
  world: WorldState,
  x: number,
  y: number,
  radius: number,
): Hearth | null {
  let best: Hearth | null = null;
  let bestDistSq = radius * radius;
  for (const h of world.hearths) {
    if (h.storedFood.length === 0) continue;
    const dSq = (h.x - x) ** 2 + (h.y - y) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = h;
    }
  }
  return best;
}

/**
 * Updates one living creature's internal needs, affect, spatial memories,
 * autonomous decisions, and movement.
 */
export function updateCreatureBehavior(
  world: WorldState,
  creature: Creature,
  livingCount: number,
  dt: number,
  rng: Rng,
  hooks: BehaviorTickHooks,
): void {
  const now = world.simTimeSeconds;

  // 1. Update timers, physiological needs, memory decay, and affect
  creature.ageSeconds += dt;
  if (creature.reproductionCooldown > 0) {
    creature.reproductionCooldown = Math.max(0, creature.reproductionCooldown - dt);
  }
  if (creature.blessedGlowTimer > 0) {
    creature.blessedGlowTimer = Math.max(0, creature.blessedGlowTimer - dt);
  }
  if (creature.socialCommitTimer > 0) {
    creature.socialCommitTimer = Math.max(0, creature.socialCommitTimer - dt);
  }
  if (creature.parentWaitTimer > 0) {
    creature.parentWaitTimer = Math.max(0, creature.parentWaitTimer - dt);
  }

  decayCreatureMemories(creature, dt);

  const sizeMetabolism = 0.85 + 0.15 * creature.traits.sizeGene;
  const workMult = getWorkMetabolicMultipliers(world, creature);

  // Phase 4: Weather metabolic multipliers (mitigated by hearth/tree shelter)
  let weatherHungerMult = 1.0;
  let weatherThirstMult = 1.0;
  if (isWeatherEnabled(world) && world.weather) {
    const shelter = getCreatureShelterStatus(world, creature);
    const exposure = 1 - shelter.protection;
    if (world.weather.kind === "ColdSnap") {
      weatherHungerMult = 1 + (SIM_CONFIG.WEATHER_COLD_HUNGER_MULT - 1) * exposure;
    } else if (world.weather.kind === "DrySpell") {
      weatherThirstMult = SIM_CONFIG.WEATHER_DRY_THIRST_MULT;
    } else if (world.weather.kind === "Rain") {
      weatherThirstMult = SIM_CONFIG.WEATHER_RAIN_THIRST_MULT;
    }
  }

  creature.hunger = clamp(
    creature.hunger +
      SIM_CONFIG.HUNGER_RATE * sizeMetabolism * workMult.hunger * weatherHungerMult * dt,
    0,
    100,
  );
  creature.thirst = clamp(
    creature.thirst +
      SIM_CONFIG.THIRST_RATE * sizeMetabolism * workMult.thirst * weatherThirstMult * dt,
    0,
    100,
  );

  if (creature.hunger >= 98) {
    creature.health = clamp(
      creature.health - SIM_CONFIG.HEALTH_DECAY_STARVE * dt,
      0,
      100,
    );
  }
  if (creature.thirst >= 98) {
    creature.health = clamp(
      creature.health - SIM_CONFIG.HEALTH_DECAY_DEHYDRATE * dt,
      0,
      100,
    );
  }
  if (creature.hunger < 65 && creature.thirst < 65 && creature.energy > 25) {
    const regenMultiplier = creature.activity === "Resting" ? 1.5 : 1.0;
    creature.health = clamp(
      creature.health + SIM_CONFIG.HEALTH_REGEN_RATE * regenMultiplier * dt,
      0,
      100,
    );
  }

  updateCreatureAffect(world, creature, now, dt);
  const affectState = getAffectState(creature.affect);

  // 2. Continue active timed behaviors unless an emergency interrupts
  if (creature.activity === "Eating") {
    creature.vx = 0;
    creature.vy = 0;
    creature.actionTimer -= dt;
    creature.energy = clamp(
      creature.energy - SIM_CONFIG.ENERGY_DRAIN_IDLE * dt,
      0,
      100,
    );
    creature.motivation = "Nourishing on berries";
    if (creature.actionTimer <= 0) {
      creature.activity = "Wandering";
      creature.targetFoodId = null;
      creature.targetMemoryId = null;
    }
    return;
  }

  if (creature.activity === "Drinking") {
    creature.vx = 0;
    creature.vy = 0;
    creature.thirst = clamp(
      creature.thirst - SIM_CONFIG.DRINK_RATE * dt,
      0,
      100,
    );
    creature.energy = clamp(
      creature.energy - SIM_CONFIG.ENERGY_DRAIN_IDLE * dt,
      0,
      100,
    );
    creature.motivation = "Drinking fresh water";
    if (creature.thirst <= 8) {
      const wasReturn = creature.targetMemoryId !== null;
      reinforceMemory(
        creature,
        "water",
        creature.x,
        creature.y,
        now,
        0.26,
        wasReturn,
        (id) => world.lineage[id]?.name,
      );
      hooks.onObservedConsumption(creature, "water", creature.x, creature.y);
      creature.activity = "Wandering";
      creature.targetX = null;
      creature.targetY = null;
      creature.targetMemoryId = null;
    }
    return;
  }

  if (creature.activity === "Resting" || creature.activity === "Resting near companion") {
    const criticalNeed =
      creature.hunger >= SIM_CONFIG.HUNGER_URGENT_THRESHOLD ||
      creature.thirst >= SIM_CONFIG.THIRST_URGENT_THRESHOLD;

    if (!criticalNeed && creature.energy < SIM_CONFIG.ENERGY_WAKE_THRESHOLD) {
      creature.vx = 0;
      creature.vy = 0;
      const prevEnergy = creature.energy;
      const nearStockedHearth = world.hearths.some(
        (h) =>
          h.storedFood.length > 0 &&
          Math.hypot(h.x - creature.x, h.y - creature.y) <=
            SIM_CONFIG.HEARTH_RADIUS * 1.4,
      );
      const restRate =
        SIM_CONFIG.ENERGY_RECOVER_REST * (nearStockedHearth ? 1.25 : 1.0);
      creature.energy = clamp(creature.energy + restRate * dt, 0, 100);
      const hasCloseCompanion = world.creatures.some((o) => {
        if (!o.alive || o.id === creature.id) return false;
        const b = getSocialBond(creature, o.id);
        return (
          b !== undefined &&
          (b.familiarity >= 30 || b.attachment >= 30) &&
          Math.hypot(o.x - creature.x, o.y - creature.y) <= 68
        );
      });
      creature.activity = hasCloseCompanion ? "Resting near companion" : "Resting";
      creature.motivation =
        affectState === "Distressed" || affectState === "Uneasy"
          ? "Resting to recover calm"
          : nearStockedHearth
          ? "Resting by a stocked hearth"
          : hasCloseCompanion
          ? "Resting alongside a companion"
          : "Resting peacefully";
      if (prevEnergy < 75 && creature.energy >= 75) {
        reinforceMemory(creature, "restorative", creature.x, creature.y, now, 0.22);
      }
      return;
    }
    creature.activity = "Wandering";
    creature.targetMemoryId = null;
  }

  // 2b. Emergency interruption of active provisioning / carrying
  if (creature.carriedFood !== null || creature.provisioningTask !== null) {
    if (creature.hunger >= SIM_CONFIG.WORK_ABORT_HUNGER) {
      if (creature.carriedFood !== null) {
        const eaten = consumeCarriedFood(creature);
        abortProvisioning(world, creature, false);
        if (eaten) {
          creature.activity = "Eating";
          creature.actionTimer = SIM_CONFIG.EAT_DURATION;
          creature.motivation = "Interrupted work to eat carried berry";
          creature.vx = 0;
          creature.vy = 0;
          return;
        }
      } else {
        abortProvisioning(world, creature, false);
      }
    } else if (
      creature.thirst >= SIM_CONFIG.WORK_ABORT_THIRST ||
      creature.energy <= SIM_CONFIG.WORK_ABORT_ENERGY ||
      creature.affect.stress >= SIM_CONFIG.WORK_ABORT_STRESS ||
      creature.health < 45
    ) {
      abortProvisioning(world, creature, true);
    }
  }

  // 2c. Continue active provisioning (carrying food or picking up claimed surplus food)
  if (creature.carriedFood !== null) {
    creature.activity = "Carrying food to hearth";
    const task = creature.provisioningTask;
    let destX: number | null = null;
    let destY: number | null = null;
    let targetHearth: Hearth | null = null;

    if (task?.targetHearthId) {
      const h = world.hearths.find((item) => item.id === task.targetHearthId) ?? null;
      if (h && getAvailableHearthSlots(world, h, creature.id) > 0) {
        targetHearth = h;
        destX = h.x;
        destY = h.y;
      }
    } else if (task?.candidateHearthPosition) {
      const pos = task.candidateHearthPosition;
      if (isValidHearthFormationSpot(world, pos.x, pos.y)) {
        destX = pos.x;
        destY = pos.y;
      } else {
        // Redirect if another hearth appeared nearby
        const nearbyH = world.hearths.find(
          (h) =>
            Math.hypot(h.x - pos.x, h.y - pos.y) <= SIM_CONFIG.HEARTH_MIN_SPACING &&
            getAvailableHearthSlots(world, h, creature.id) > 0,
        );
        if (nearbyH && task) {
          task.targetHearthId = nearbyH.id;
          delete task.candidateHearthPosition;
          reserveHearthDeposit(world, nearbyH, creature.id);
          targetHearth = nearbyH;
          destX = nearbyH.x;
          destY = nearbyH.y;
        }
      }
    }

    // Fallback: try any familiar hearth with available space
    if (destX === null || destY === null) {
      for (const assoc of creature.hearthAssociations) {
        const h = world.hearths.find((item) => item.id === assoc.hearthId);
        if (h && getAvailableHearthSlots(world, h, creature.id) > 0) {
          targetHearth = h;
          destX = h.x;
          destY = h.y;
          if (task) {
            task.targetHearthId = h.id;
            delete task.candidateHearthPosition;
          }
          reserveHearthDeposit(world, h, creature.id);
          break;
        }
      }
    }

    if (destX === null || destY === null) {
      abortProvisioning(world, creature, true);
    } else {
      creature.motivation = targetHearth
        ? `Carrying berry to ${targetHearth.name}`
        : "Carrying berry to establish a hearth";
      creature.targetX = destX;
      creature.targetY = destY;

      const dist = moveToward(
        world,
        creature,
        destX,
        destY,
        dt,
        SIM_CONFIG.CARRY_SPEED_MULTIPLIER,
      );
      creature.energy = clamp(
        creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * workMult.energy * dt,
        0,
        100,
      );

      if (task) {
        if (task.lastDist === undefined || dist < task.lastDist - 3) {
          task.lastProgressAt = now;
          task.lastDist = dist;
        } else if (now - task.lastProgressAt > SIM_CONFIG.NO_PROGRESS_TIMEOUT_SECONDS) {
          abortProvisioning(world, creature, true);
          return;
        }
      }

      if (dist <= 18) {
        if (targetHearth) {
          const dep = depositCarriedFoodToHearth(world, creature, targetHearth);
          releaseCreatureClaimsAndReservations(world, creature.id);
          creature.provisioningTask = null;
          creature.provisioningCooldownUntil =
            now + SIM_CONFIG.PROVISIONING_COOLDOWN_SECONDS;
          creature.activity = "Wandering";
          creature.vx = 0;
          creature.vy = 0;
          if (dep) {
            hooks.onHearthDeposit(creature, targetHearth);
          } else {
            dropCarriedFood(world, creature);
          }
        } else {
          const created = createHearthWithCarriedFood(
            world,
            creature,
            destX,
            destY,
            rng,
          );
          releaseCreatureClaimsAndReservations(world, creature.id);
          creature.provisioningTask = null;
          creature.provisioningCooldownUntil =
            now + SIM_CONFIG.PROVISIONING_COOLDOWN_SECONDS;
          creature.activity = "Wandering";
          creature.vx = 0;
          creature.vy = 0;
          if (created) {
            hooks.onHearthCreated(creature, created);
          } else {
            dropCarriedFood(world, creature);
          }
        }
      }
      return;
    }
  } else if (creature.provisioningTask?.targetFoodId) {
    const task = creature.provisioningTask;
    const food = world.foods.find((f) => f.id === task.targetFoodId) ?? null;
    if (!food) {
      abortProvisioning(world, creature, false);
    } else {
      creature.activity = "Seeking surplus food";
      creature.motivation = "Gathering surplus berry for hearth";
      creature.targetX = food.x;
      creature.targetY = food.y;

      const dist = moveToward(world, creature, food.x, food.y, dt, 1.0);
      creature.energy = clamp(
        creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * workMult.energy * dt,
        0,
        100,
      );

      if (task.lastDist === undefined || dist < task.lastDist - 3) {
        task.lastProgressAt = now;
        task.lastDist = dist;
        claimFoodResource(world, food.id, creature.id);
      } else if (now - task.lastProgressAt > SIM_CONFIG.NO_PROGRESS_TIMEOUT_SECONDS) {
        abortProvisioning(world, creature, false);
        return;
      }

      if (dist <= 12) {
        const picked = pickupGroundFood(world, creature, food.id);
        if (picked) {
          task.targetFoodId = null;
          task.lastProgressAt = now;
          task.lastDist = undefined;
          creature.activity = "Carrying food to hearth";
          hooks.onPickupFood(creature, food.x, food.y);
        } else {
          abortProvisioning(world, creature, false);
        }
      }
      return;
    }
  }

  // 3. Evaluate next autonomous priority
  const urgentThirst = creature.thirst >= SIM_CONFIG.THIRST_URGENT_THRESHOLD;
  const urgentHunger = creature.hunger >= SIM_CONFIG.HUNGER_URGENT_THRESHOLD;
  const restThreshold =
    SIM_CONFIG.ENERGY_REST_THRESHOLD +
    (affectState === "Distressed" ? 8 : affectState === "Uneasy" ? 4 : 0);

  if (!urgentThirst && !urgentHunger && creature.energy <= restThreshold) {
    creature.activity = "Resting";
    creature.motivation =
      affectState === "Distressed"
        ? "Pausing to recover from distress"
        : "Stopping to rest";
    creature.targetX = null;
    creature.targetY = null;
    creature.targetFoodId = null;
    creature.targetMateId = null;
    creature.targetMemoryId = null;
    creature.vx = 0;
    creature.vy = 0;
    return;
  }

  const wantsWater =
    urgentThirst ||
    (creature.thirst >= SIM_CONFIG.THIRST_SEEK_THRESHOLD &&
      creature.thirst >= creature.hunger);
  const wantsFood =
    !wantsWater &&
    (urgentHunger || creature.hunger >= SIM_CONFIG.HUNGER_SEEK_THRESHOLD);

  // Seek water (immediate shoreline perception -> water memory -> broader exploration)
  if (wantsWater) {
    creature.activity = "Seeking water";
    creature.targetFoodId = null;
    creature.targetMateId = null;

    const immediateSpot = findNearestDrinkSpot(
      world,
      creature.x,
      creature.y,
      SIM_CONFIG.WATER_SENSE_TILES,
    );

    if (immediateSpot) {
      creature.motivation =
        creature.targetMemoryId !== null
          ? "Approaching remembered water edge"
          : "Heading to nearby water";
      creature.targetX = immediateSpot.x;
      creature.targetY = immediateSpot.y;
      const dist = moveToward(
        world,
        creature,
        immediateSpot.x,
        immediateSpot.y,
        dt,
        1.05,
      );
      creature.energy = clamp(
        creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * dt,
        0,
        100,
      );
      if (dist <= 10) {
        creature.activity = "Drinking";
        creature.vx = 0;
        creature.vy = 0;
      }
      return;
    }

    // Consult water memory if no shoreline is in immediate sight
    let mem =
      creature.targetMemoryId !== null
        ? creature.memories.find(
            (m) => m.id === creature.targetMemoryId && m.category === "water",
          ) ?? null
        : null;

    if (!mem) {
      mem = selectBestMemory(creature, "water", now, world.creatures);
      if (mem) creature.targetMemoryId = mem.id;
    }

    if (mem) {
      creature.motivation = "Returning to remembered water spot";
      creature.targetX = mem.x;
      creature.targetY = mem.y;
      const dist = moveToward(world, creature, mem.x, mem.y, dt, 1.05);
      creature.energy = clamp(
        creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * dt,
        0,
        100,
      );
      if (dist <= SIM_CONFIG.MEMORY_ARRIVE_RADIUS) {
        // Arrived at remembered water spot without finding immediate water edge
        markMemoryDepleted(creature, mem.id, now);
        creature.targetMemoryId = null;
        creature.targetX = null;
        creature.targetY = null;
      }
      return;
    }

    // Fallback: explore outward (or broader search only when urgently dehydrated)
    if (urgentThirst) {
      const farSpot = findNearestDrinkSpot(world, creature.x, creature.y, 18);
      if (farSpot) {
        creature.motivation = "Desperately searching for water";
        const dist = moveToward(world, creature, farSpot.x, farSpot.y, dt, 1.08);
        creature.energy = clamp(
          creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * dt,
          0,
          100,
        );
        if (dist <= 10) {
          creature.activity = "Drinking";
          creature.vx = 0;
          creature.vy = 0;
        }
        return;
      }
    }
  }

  // Seek food (immediate berry or stocked hearth perception -> memory/known hearth -> exploration)
  if (wantsFood || (urgentHunger && creature.hunger >= SIM_CONFIG.HUNGER_SEEK_THRESHOLD)) {
    let food =
      creature.targetFoodId !== null
        ? world.foods.find((f) => f.id === creature.targetFoodId) ?? null
        : null;

    if (!food) {
      food = findNearestFood(
        world,
        creature.x,
        creature.y,
        SIM_CONFIG.FOOD_SENSE_RADIUS,
      );
    }

    const isYoung = getLifeStage(creature) === "Young";
    // Young creatures leave hearth reserves untouched until ground food is gone from the map
    const canEatFromHearth = isYoung
      ? world.foods.length === 0
      : !food || urgentHunger;

    const nearHearth = canEatFromHearth
      ? findNearestStockedHearth(
          world,
          creature.x,
          creature.y,
          SIM_CONFIG.FOOD_SENSE_RADIUS,
        )
      : null;

    // Update local knowledge of any hearth within perception range
    for (const h of world.hearths) {
      if (Math.hypot(h.x - creature.x, h.y - creature.y) <= SIM_CONFIG.FOOD_SENSE_RADIUS) {
        const existingAssoc = creature.hearthAssociations.find((a) => a.hearthId === h.id);
        if (existingAssoc) {
          existingAssoc.lastSeenAt = now;
          existingAssoc.lastKnownFoodCount = h.storedFood.length;
        }
      }
    }

    const foodDist = food ? Math.hypot(food.x - creature.x, food.y - creature.y) : Infinity;
    const hearthDist = nearHearth
      ? Math.hypot(nearHearth.x - creature.x, nearHearth.y - creature.y)
      : Infinity;

    if (nearHearth && (!food || (urgentHunger && hearthDist < foodDist))) {
      creature.activity = "Seeking food";
      creature.targetFoodId = null;
      creature.targetMateId = null;
      creature.targetX = nearHearth.x;
      creature.targetY = nearHearth.y;
      creature.motivation = `Foraging from ${nearHearth.name}`;

      const dist = moveToward(world, creature, nearHearth.x, nearHearth.y, dt, 1.05);
      creature.energy = clamp(
        creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * dt,
        0,
        100,
      );
      if (dist <= 16) {
        const consumed = consumeHearthFood(world, creature, nearHearth);
        if (consumed) {
          reinforceMemory(
            creature,
            "food",
            nearHearth.x,
            nearHearth.y,
            now,
            0.26,
            creature.targetMemoryId !== null,
            (id) => world.lineage[id]?.name,
          );
          hooks.onObservedConsumption(creature, "food", nearHearth.x, nearHearth.y);
          creature.activity = "Eating";
          creature.actionTimer = SIM_CONFIG.EAT_DURATION;
          creature.vx = 0;
          creature.vy = 0;
        }
      }
      return;
    }

    if (food) {
      creature.activity = "Seeking food";
      creature.targetFoodId = food.id;
      creature.targetMateId = null;
      creature.targetX = food.x;
      creature.targetY = food.y;
      creature.motivation =
        creature.targetMemoryId !== null
          ? "Found berries at remembered spot"
          : "Foraging nearby berries";

      const dist = moveToward(world, creature, food.x, food.y, dt, 1.05);
      creature.energy = clamp(
        creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * dt,
        0,
        100,
      );
      if (dist <= 11) {
        const wasReturn = creature.targetMemoryId !== null;
        const consumed = hooks.onConsumeFood(food.id, creature);
        if (consumed) {
          const boost = consumed.source === "divine" ? 0.34 : 0.26;
          const mem = reinforceMemory(
            creature,
            "food",
            consumed.x,
            consumed.y,
            now,
            boost,
            wasReturn,
            (id) => world.lineage[id]?.name,
          );
          if (wasReturn && mem.visitCount === 1) {
            addJournalEntry(
              creature,
              now,
              "return",
              "Returned to a remembered food spot and found berries.",
            );
          }
          hooks.onObservedConsumption(creature, "food", consumed.x, consumed.y);
        }
        creature.activity = "Eating";
        creature.actionTimer = SIM_CONFIG.EAT_DURATION;
        creature.vx = 0;
        creature.vy = 0;
      }
      return;
    } else {
      creature.targetFoodId = null;
    }

    // No berries in immediate perception: consult spatial food memories
    let foodMem =
      creature.targetMemoryId !== null
        ? creature.memories.find(
            (m) => m.id === creature.targetMemoryId && m.category === "food",
          ) ?? null
        : null;

    if (!foodMem) {
      const candidate = selectBestMemory(creature, "food", now, world.creatures);
      if (candidate) {
        // Content & curious beings occasionally explore instead of always taking the familiar route
        const exploreChance =
          !urgentHunger &&
          (affectState === "Content" || affectState === "Calm")
            ? creature.traits.curiosity * 0.25
            : 0;
        if (rng.next() >= exploreChance) {
          foodMem = candidate;
          creature.targetMemoryId = candidate.id;
        }
      }
    }

    if (foodMem) {
      creature.activity = "Seeking food";
      creature.motivation =
        affectState === "Distressed" || affectState === "Uneasy"
          ? "Seeking safety in a familiar food spot"
          : "Returning to remembered food clearing";
      creature.targetX = foodMem.x;
      creature.targetY = foodMem.y;

      const dist = moveToward(world, creature, foodMem.x, foodMem.y, dt, 1.02);
      creature.energy = clamp(
        creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * dt,
        0,
        100,
      );

      if (dist <= SIM_CONFIG.MEMORY_ARRIVE_RADIUS) {
        // Reached remembered clearing, and no food was sensed nearby
        markMemoryDepleted(creature, foodMem.id, now);
        creature.affect.stress = clamp(creature.affect.stress + 4, 0, 100);
        creature.targetMemoryId = null;
        creature.targetX = null;
        creature.targetY = null;
      }
      return;
    }

    // Actively explore for food when hungry with no usable memory
    creature.activity = "Seeking food";
    creature.motivation = "Exploring for food";
    creature.targetMemoryId = null;
  } else {
    // Seek companion for reproduction when thriving
    if (isEligibleForReproduction(creature, livingCount)) {
      const crowdRatio = livingCount / SIM_CONFIG.SOFT_POPULATION_CAP;
      const affectReady = affectState !== "Distressed";
      const canSeekMate = affectReady && (crowdRatio < 1 || rng.next() < 0.25);

      if (canSeekMate) {
        let mate =
          creature.targetMateId !== null
            ? world.creatures.find(
                (c) =>
                  c.id === creature.targetMateId &&
                  isEligibleForReproduction(c, livingCount),
              ) ?? null
            : null;

        if (!mate) {
          mate = findNearestMate(world, creature, livingCount);
        }

        if (mate) {
          creature.activity = "Seeking companion";
          creature.motivation = `Approaching ${mate.name}`;
          creature.targetMateId = mate.id;
          const dist = moveToward(world, creature, mate.x, mate.y, dt, 0.95);
          creature.energy = clamp(
            creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * 0.85 * dt,
            0,
            100,
          );
          if (dist <= SIM_CONFIG.MATE_INTERACT_RADIUS) {
            creature.activity = "Bonding";
            creature.motivation = `Bonding with ${mate.name}`;
            hooks.onReproduce(creature, mate);
            creature.targetMateId = null;
          }
          return;
        }
      }
    }

    // Safe social preferences (after survival needs and reproduction)
    const devProgress = getDevelopmentalProgress(creature);
    const needsComfortable =
      creature.hunger < 55 && creature.thirst < 55 && creature.energy > 34;

    // 3a. Young flexible caregiver proximity (fades smoothly toward adulthood)
    if (devProgress < 0.95 && needsComfortable && creature.primaryCaregiverId) {
      const caregiver = world.creatures.find(
        (c) => c.alive && c.id === creature.primaryCaregiverId,
      );
      if (caregiver) {
        const dist = Math.hypot(caregiver.x - creature.x, caregiver.y - creature.y);
        const alreadyFollowing =
          creature.activity === "Accompanying caregiver" &&
          creature.socialCommitTimer > 0;
        const triggerDist = alreadyFollowing
          ? SIM_CONFIG.CAREGIVER_PREF_MAX_DIST
          : SIM_CONFIG.CAREGIVER_SEPARATION_DIST;

        // Higher curiosity slightly reduces strict closeness, age reduces dependence smoothly
        const willingness = (1 - devProgress) * (1 - creature.traits.curiosity * 0.28);
        if (
          dist > triggerDist &&
          dist <= SIM_CONFIG.SOCIAL_PERCEPTION_RADIUS * 1.9 &&
          creature.socialCooldownUntil <= now &&
          (alreadyFollowing || willingness > 0.2)
        ) {
          creature.activity = "Accompanying caregiver";
          creature.motivation = `Staying near caregiver ${caregiver.name}`;
          creature.socialTargetId = caregiver.id;
          if (!alreadyFollowing) {
            creature.socialCommitTimer = SIM_CONFIG.CAREGIVER_COMMIT_SECONDS;
          }

          const rem = moveToward(
            world,
            creature,
            caregiver.x,
            caregiver.y,
            dt,
            0.98,
          );
          creature.energy = clamp(
            creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * 0.72 * dt,
            0,
            100,
          );
          if (rem <= SIM_CONFIG.CAREGIVER_PREF_MIN_DIST) {
            creature.socialCommitTimer = 0;
            creature.socialCooldownUntil = now + SIM_CONFIG.CAREGIVER_RETRY_COOLDOWN * 0.5;
            creature.activity = "Wandering";
          }
          return;
        }
      }
    }

    // 3b. Reciprocal brief parental waiting for a lagging young offspring
    if (devProgress >= 1 && needsComfortable && creature.health > 65) {
      const continuingWait =
        creature.activity === "Waiting for offspring" && creature.parentWaitTimer > 0;

      if (continuingWait) {
        creature.vx = 0;
        creature.vy = 0;
        creature.energy = clamp(
          creature.energy - SIM_CONFIG.ENERGY_DRAIN_IDLE * dt,
          0,
          100,
        );
        return;
      }

      if (creature.parentWaitCooldownUntil <= now) {
        const laggingChild = world.creatures.find((o) => {
          if (!o.alive || o.id === creature.id) return false;
          if (!o.parentIds.includes(creature.id)) return false;
          if (getDevelopmentalProgress(o) >= 0.85) return false;
          const d = Math.hypot(o.x - creature.x, o.y - creature.y);
          return d >= SIM_CONFIG.PARENT_WAIT_MIN_DIST && d <= SIM_CONFIG.PARENT_WAIT_MAX_DIST;
        });

        if (laggingChild && rng.next() < 0.25) {
          creature.activity = "Waiting for offspring";
          creature.motivation = `Pausing near ${laggingChild.name}`;
          creature.parentWaitTimer = SIM_CONFIG.PARENT_WAIT_MAX_SECONDS;
          creature.parentWaitCooldownUntil = now + SIM_CONFIG.PARENT_WAIT_COOLDOWN;
          creature.facing = Math.atan2(
            laggingChild.y - creature.y,
            laggingChild.x - creature.x,
          );
          creature.vx = 0;
          creature.vy = 0;
          return;
        }
      }
    }

    // 3c. Gentle attraction toward a nearby strongly attached companion when calm & idle
    if (needsComfortable && affectState !== "Distressed" && creature.socialCooldownUntil <= now) {
      const continuingComp =
        creature.activity === "Seeking familiar companion" &&
        creature.socialCommitTimer > 0 &&
        creature.socialTargetId !== null;

      if (continuingComp) {
        const target = world.creatures.find(
          (c) => c.alive && c.id === creature.socialTargetId,
        );
        if (target) {
          const dist = moveToward(world, creature, target.x, target.y, dt, 0.82);
          creature.energy = clamp(
            creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * 0.65 * dt,
            0,
            100,
          );
          if (dist <= 46) {
            creature.socialCommitTimer = 0;
            creature.socialCooldownUntil = now + 22;
            creature.activity = "Wandering";
          }
          return;
        }
      }

      if (rng.next() < (1 - creature.traits.curiosity * 0.65) * 0.03) {
        let bestComp: Creature | null = null;
        let bestAttach = 46;
        for (const bond of creature.socialBonds) {
          if (bond.attachment < bestAttach) continue;
          const other = world.creatures.find((c) => c.alive && c.id === bond.targetId);
          if (!other) continue;
          const d = Math.hypot(other.x - creature.x, other.y - creature.y);
          if (d > 75 && d <= SIM_CONFIG.SOCIAL_PERCEPTION_RADIUS * 1.4) {
            bestAttach = bond.attachment;
            bestComp = other;
          }
        }
        if (bestComp) {
          creature.activity = "Seeking familiar companion";
          creature.motivation = `Joining familiar ${bestComp.name}`;
          creature.socialTargetId = bestComp.id;
          creature.socialCommitTimer = 3.2;
          creature.socialCooldownUntil = now + 24;
          return;
        }
      }
    }

    // 3c-bis. Phase 4: Seek shelter & warmth during harsh weather (ColdSnap or fatiguing Rain)
    if (
      isHarshWeather(world) &&
      world.weather &&
      creature.hunger < SIM_CONFIG.HUNGER_SEEK_THRESHOLD &&
      creature.thirst < SIM_CONFIG.THIRST_SEEK_THRESHOLD &&
      (world.weather.kind === "ColdSnap" ||
        creature.energy < 65 ||
        creature.affect.stress >= 30)
    ) {
      const shelter = getCreatureShelterStatus(world, creature);
      if (shelter.sheltered) {
        creature.activity = "Sheltering";
        creature.vx = 0;
        creature.vy = 0;
        creature.energy = clamp(
          creature.energy + SIM_CONFIG.ENERGY_RECOVER_REST * 0.55 * dt,
          0,
          100,
        );
        if (shelter.hearth) {
          shelter.hearth.lastMeaningfulUseAt = now;
          creature.motivation =
            world.weather.kind === "ColdSnap"
              ? `Warming by ${shelter.hearth.name}`
              : `Sheltering by ${shelter.hearth.name}`;
        } else {
          creature.motivation = "Sheltering beneath tree canopy";
        }
        return;
      }

      // Find nearest hearth (preferring known hearths) or fallback to nearest tree
      let shelterX: number | null = null;
      let shelterY: number | null = null;
      let shelterLabel = "hearth";
      let bestDist = 420;

      for (const h of world.hearths) {
        const d = Math.hypot(h.x - creature.x, h.y - creature.y);
        const isKnown = creature.hearthAssociations.some((a) => a.hearthId === h.id);
        const effectiveDist = isKnown ? d * 0.75 : d;
        if (effectiveDist < bestDist) {
          bestDist = effectiveDist;
          shelterX = h.x;
          shelterY = h.y;
          shelterLabel = h.name;
        }
      }

      if (shelterX === null) {
        let bestTreeDist = 280;
        for (const t of world.trees) {
          const d = Math.hypot(t.x - creature.x, t.y - creature.y);
          if (d < bestTreeDist) {
            bestTreeDist = d;
            shelterX = t.x;
            shelterY = t.y;
            shelterLabel = "tree canopy";
          }
        }
      }

      if (shelterX !== null && shelterY !== null) {
        creature.activity = "Seeking shelter";
        creature.motivation =
          world.weather.kind === "ColdSnap"
            ? `Seeking warmth at ${shelterLabel}`
            : `Seeking shelter at ${shelterLabel}`;
        creature.targetX = shelterX;
        creature.targetY = shelterY;
        moveToward(world, creature, shelterX, shelterY, dt, 1.0);
        const coldEnergyMult =
          world.weather.kind === "ColdSnap"
            ? SIM_CONFIG.WEATHER_COLD_ENERGY_MULT
            : 1.0;
        creature.energy = clamp(
          creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * coldEnergyMult * dt,
          0,
          100,
        );
        return;
      }
    }

    // 3d. Voluntary cooperative provisioning (Adult/Elder, or Late Young on short safe trips)
    const provisioningEnabled =
      world.flags?.enableProvisioning ?? SIM_CONFIG.ENABLE_PROVISIONING;
    const lateYoungEnabled =
      world.flags?.enableLateYoungProvisioning ??
      SIM_CONFIG.ENABLE_LATE_YOUNG_PROVISIONING;

    if (
      provisioningEnabled &&
      creature.carriedFood === null &&
      creature.provisioningTask === null &&
      creature.provisioningCooldownUntil <= now
    ) {
      const isAdultOrElder = devProgress >= 1;
      const isEligibleLateYoung =
        !isAdultOrElder &&
        lateYoungEnabled &&
        devProgress >= SIM_CONFIG.YOUNG_MIN_DEVELOPMENT_PROGRESS &&
        creature.observedProvisioning &&
        creature.hunger <= SIM_CONFIG.YOUNG_WORK_START_MAX_HUNGER &&
        creature.thirst <= SIM_CONFIG.YOUNG_WORK_START_MAX_THIRST &&
        creature.energy >= SIM_CONFIG.YOUNG_WORK_START_MIN_ENERGY &&
        creature.affect.stress <= 30 &&
        creature.health >= SIM_CONFIG.WORK_START_MIN_HEALTH;

      const isEligibleAdult =
        isAdultOrElder &&
        creature.hunger <= SIM_CONFIG.WORK_START_MAX_HUNGER &&
        creature.thirst <= SIM_CONFIG.WORK_START_MAX_THIRST &&
        creature.energy >= SIM_CONFIG.WORK_START_MIN_ENERGY &&
        creature.affect.stress <= SIM_CONFIG.WORK_START_MAX_STRESS &&
        creature.health >= SIM_CONFIG.WORK_START_MIN_HEALTH;

      if (isEligibleAdult || isEligibleLateYoung) {
        // Choose destination: familiar hearth needing reserve, or restorative spot to establish one (Adults only)
        let chosenHearth: Hearth | null = null;
        let candidatePos: { x: number; y: number } | undefined;

        for (const assoc of creature.hearthAssociations) {
          const h = world.hearths.find((item) => item.id === assoc.hearthId);
          if (!h) continue;
          const targetReserve = getDynamicHearthReserveTarget(world, h);
          if (assoc.lastKnownFoodCount >= targetReserve) continue;
          if (getAvailableHearthSlots(world, h, creature.id) <= 0) continue;
          if (!chosenHearth) chosenHearth = h;
        }

        // Also notice any nearby hearth within social range that has space
        if (!chosenHearth) {
          for (const h of world.hearths) {
            const targetReserve = getDynamicHearthReserveTarget(world, h);
            if (
              Math.hypot(h.x - creature.x, h.y - creature.y) <=
                SIM_CONFIG.SOCIAL_PERCEPTION_RADIUS * 1.3 &&
              h.storedFood.length < targetReserve &&
              getAvailableHearthSlots(world, h, creature.id) > 0
            ) {
              chosenHearth = h;
              updateHearthAssociation(creature, h, now, 8, false);
              break;
            }
          }
        }

        if (!chosenHearth && isEligibleAdult) {
          const restMem = creature.memories.find(
            (m) =>
              m.category === "restorative" &&
              m.experiences >= SIM_CONFIG.HEARTH_FORMATION_REST_EXPERIENCES &&
              isValidHearthFormationSpot(world, m.x, m.y),
          );
          if (restMem) {
            candidatePos = { x: restMem.x, y: restMem.y };
          }
        }

        const destX = chosenHearth ? chosenHearth.x : candidatePos?.x ?? null;
        const destY = chosenHearth ? chosenHearth.y : candidatePos?.y ?? null;

        if (destX !== null && destY !== null) {
          const maxFoodSearch = isEligibleLateYoung
            ? SIM_CONFIG.YOUNG_MAX_TRIP_DISTANCE
            : SIM_CONFIG.FOOD_SENSE_RADIUS * 1.4;

          // Avoid taking the sole nearby berry if another creature nearby is urgently hungry
          const urgentNeighborNearby = world.creatures.some(
            (o) =>
              o.alive &&
              o.id !== creature.id &&
              o.hunger >= 75 &&
              Math.hypot(o.x - creature.x, o.y - creature.y) <= 110,
          );

          let surplusFood: FoodItem | null = null;
          let bestFoodDist = maxFoodSearch;
          let nearbyFoodCount = 0;

          for (const f of world.foods) {
            const dToSelf = Math.hypot(f.x - creature.x, f.y - creature.y);
            if (dToSelf <= maxFoodSearch) nearbyFoodCount += 1;
            if (dToSelf > bestFoodDist) continue;
            if (isFoodClaimedByOther(world, f.id, creature.id)) continue;
            // Don't pick up berries already sitting inside a hearth radius
            if (Math.hypot(f.x - destX, f.y - destY) <= SIM_CONFIG.HEARTH_RADIUS * 0.8) {
              continue;
            }
            const tripDist = dToSelf + Math.hypot(destX - f.x, destY - f.y);
            const maxTrip = isEligibleLateYoung
              ? SIM_CONFIG.YOUNG_MAX_TRIP_DISTANCE * 1.6
              : 420;
            if (tripDist > maxTrip) continue;
            bestFoodDist = dToSelf;
            surplusFood = f;
          }

          if (surplusFood && (!urgentNeighborNearby || nearbyFoodCount >= 2)) {
            if (claimFoodResource(world, surplusFood.id, creature.id)) {
              const reservedOk = chosenHearth
                ? reserveHearthDeposit(world, chosenHearth, creature.id)
                : true;
              if (reservedOk) {
                creature.provisioningTask = {
                  targetFoodId: surplusFood.id,
                  targetHearthId: chosenHearth ? chosenHearth.id : null,
                  candidateHearthPosition: chosenHearth ? undefined : candidatePos,
                  startedAt: now,
                  lastProgressAt: now,
                };
                creature.activity = "Seeking surplus food";
                creature.motivation = chosenHearth
                  ? `Provisioning ${chosenHearth.name}`
                  : "Gathering berry to start a hearth";
                return;
              } else {
                releaseCreatureClaimsAndReservations(world, creature.id);
              }
            }
          }
        }
      }
    }

    creature.activity = wantsWater ? "Seeking water" : "Wandering";
    creature.motivation = wantsWater
      ? "Exploring for water"
      : affectState === "Content"
      ? "Exploring calmly"
      : affectState === "Distressed"
      ? "Wandering in distress"
      : affectState === "Uneasy"
      ? "Wandering uneasily"
      : "Wandering the valley";
    creature.targetFoodId = null;
    creature.targetMateId = null;
    creature.targetMemoryId = null;
  }

  // Shared exploration steering (used for Wandering or exploring while hungry/thirsty)
  creature.wanderTimer -= dt;
  if (
    creature.wanderTimer <= 0 ||
    creature.targetX === null ||
    creature.targetY === null
  ) {
    const spot = pickExplorationPoint(world, creature, rng);
    creature.targetX = spot.x;
    creature.targetY = spot.y;
    creature.wanderTimer = rng.range(
      2.0,
      4.5 + creature.traits.curiosity * 2.5,
    );
  }

  const speedMod =
    creature.activity === "Seeking food" || creature.activity === "Seeking water"
      ? 0.96
      : 0.72 + creature.traits.curiosity * 0.22;

  const dist = moveToward(
    world,
    creature,
    creature.targetX,
    creature.targetY,
    dt,
    speedMod,
  );
  creature.energy = clamp(
    creature.energy - SIM_CONFIG.ENERGY_DRAIN_MOVE * 0.7 * dt,
    0,
    100,
  );

  if (dist < 10) {
    creature.targetX = null;
    creature.targetY = null;
    creature.wanderTimer = Math.min(creature.wanderTimer, 1.0);
  }
}
