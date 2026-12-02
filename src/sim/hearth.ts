import { SIM_CONFIG } from "./config.ts";
import { addJournalEntry } from "./memory.ts";
import { Rng, clamp } from "./prng.ts";
import { findNearestLandPoint, isWaterAtWorld } from "./terrain.ts";
import {
  CarriedFood,
  Creature,
  DepositReservation,
  FoodItem,
  Hearth,
  HearthAssociation,
  HearthStatus,
  ResourceClaim,
  StoredBerry,
  WorldState,
} from "./types.ts";

const HEARTH_ADJECTIVES = [
  "Moss",
  "Fern",
  "Amber",
  "Quiet",
  "Sun",
  "Dew",
  "Soft",
  "Willow",
  "Clover",
  "Bramble",
  "Meadow",
  "Pebble",
];

const HEARTH_NOUNS = [
  "Hollow",
  "Glade",
  "Patch",
  "Nook",
  "Clearing",
  "Rest",
  "Ring",
  "Haven",
  "Bank",
  "Corner",
];

export function generateHearthName(rng: Rng): string {
  return `${rng.pick(HEARTH_ADJECTIVES)} ${rng.pick(HEARTH_NOUNS)}`;
}

// --- Authoritative Global Physical Food Accounting ---

export function getTotalStoredFood(world: WorldState): number {
  let total = 0;
  for (const h of world.hearths) {
    total += h.storedFood.length;
  }
  return total;
}

export function getTotalCarriedFood(world: WorldState): number {
  let total = 0;
  for (const c of world.creatures) {
    if (c.alive && c.carriedFood !== null) total += 1;
  }
  return total;
}

export function getTotalPhysicalFood(world: WorldState): number {
  return (
    world.foods.length +
    getTotalCarriedFood(world) +
    getTotalStoredFood(world)
  );
}

// --- Transient Claims & Deposit Reservations ---

export function ensureTransientArrays(world: WorldState): {
  claims: ResourceClaim[];
  reservations: DepositReservation[];
} {
  if (!world.resourceClaims) world.resourceClaims = [];
  if (!world.depositReservations) world.depositReservations = [];
  return {
    claims: world.resourceClaims,
    reservations: world.depositReservations,
  };
}

export function pruneExpiredClaimsAndReservations(world: WorldState): void {
  const { claims, reservations } = ensureTransientArrays(world);
  const now = world.simTimeSeconds;
  const livingIds = new Set(world.creatures.filter((c) => c.alive).map((c) => c.id));
  const foodIds = new Set(world.foods.map((f) => f.id));
  const hearthIds = new Set(world.hearths.map((h) => h.id));

  for (let i = claims.length - 1; i >= 0; i--) {
    const cl = claims[i];
    if (
      cl.expiresAt <= now ||
      !livingIds.has(cl.creatureId) ||
      !foodIds.has(cl.resourceId)
    ) {
      claims.splice(i, 1);
    }
  }

  for (let i = reservations.length - 1; i >= 0; i--) {
    const res = reservations[i];
    if (
      res.expiresAt <= now ||
      !livingIds.has(res.creatureId) ||
      !hearthIds.has(res.hearthId)
    ) {
      reservations.splice(i, 1);
    }
  }
}

export function isFoodClaimedByOther(
  world: WorldState,
  resourceId: string,
  creatureId: string,
): boolean {
  const { claims } = ensureTransientArrays(world);
  const now = world.simTimeSeconds;
  return claims.some(
    (c) =>
      c.resourceId === resourceId &&
      c.creatureId !== creatureId &&
      c.expiresAt > now,
  );
}

export function claimFoodResource(
  world: WorldState,
  resourceId: string,
  creatureId: string,
): boolean {
  if (isFoodClaimedByOther(world, resourceId, creatureId)) return false;
  const { claims } = ensureTransientArrays(world);
  const expiresAt = world.simTimeSeconds + SIM_CONFIG.CLAIM_DURATION_SECONDS;
  const existing = claims.find(
    (c) => c.resourceId === resourceId && c.creatureId === creatureId,
  );
  if (existing) {
    existing.expiresAt = expiresAt;
  } else {
    claims.push({ resourceId, creatureId, expiresAt });
  }
  return true;
}

export function getHearthReservationCount(
  world: WorldState,
  hearthId: string,
  excludeCreatureId?: string,
): number {
  const { reservations } = ensureTransientArrays(world);
  const now = world.simTimeSeconds;
  let count = 0;
  for (const r of reservations) {
    if (
      r.hearthId === hearthId &&
      r.expiresAt > now &&
      r.creatureId !== excludeCreatureId
    ) {
      count += 1;
    }
  }
  return count;
}

export function getTotalReservationCount(
  world: WorldState,
  excludeCreatureId?: string,
): number {
  const { reservations } = ensureTransientArrays(world);
  const now = world.simTimeSeconds;
  let count = 0;
  for (const r of reservations) {
    if (r.expiresAt > now && r.creatureId !== excludeCreatureId) count += 1;
  }
  return count;
}

export function getAvailableHearthSlots(
  world: WorldState,
  hearth: Hearth,
  creatureId?: string,
): number {
  const hearthFree =
    SIM_CONFIG.HEARTH_CAPACITY -
    hearth.storedFood.length -
    getHearthReservationCount(world, hearth.id, creatureId);
  const globalFree =
    SIM_CONFIG.MAX_TOTAL_STORED_FOOD -
    getTotalStoredFood(world) -
    getTotalReservationCount(world, creatureId);
  return Math.max(0, Math.min(hearthFree, globalFree));
}

export function reserveHearthDeposit(
  world: WorldState,
  hearth: Hearth,
  creatureId: string,
): boolean {
  if (getAvailableHearthSlots(world, hearth, creatureId) <= 0) return false;
  const { reservations } = ensureTransientArrays(world);
  const expiresAt = world.simTimeSeconds + SIM_CONFIG.CLAIM_DURATION_SECONDS * 2;
  const existing = reservations.find(
    (r) => r.hearthId === hearth.id && r.creatureId === creatureId,
  );
  if (existing) {
    existing.expiresAt = expiresAt;
  } else {
    reservations.push({ hearthId: hearth.id, creatureId, expiresAt });
  }
  return true;
}

export function releaseCreatureClaimsAndReservations(
  world: WorldState,
  creatureId: string,
): void {
  const { claims, reservations } = ensureTransientArrays(world);
  for (let i = claims.length - 1; i >= 0; i--) {
    if (claims[i].creatureId === creatureId) claims.splice(i, 1);
  }
  for (let i = reservations.length - 1; i >= 0; i--) {
    if (reservations[i].creatureId === creatureId) reservations.splice(i, 1);
  }
}

// --- Hearth Status, Associations & Validation ---

export function getHearthStatus(world: WorldState, hearth: Hearth): HearthStatus {
  if (hearth.storedFood.length > 0) return "Active";
  const idle = world.simTimeSeconds - hearth.lastMeaningfulUseAt;
  if (idle >= SIM_CONFIG.HEARTH_ABANDONMENT_SECONDS) return "Abandoned";
  if (idle >= SIM_CONFIG.HEARTH_ABANDONMENT_SECONDS * 0.4) return "Quiet";
  return "Active";
}

export function findHearthNear(
  world: WorldState,
  x: number,
  y: number,
  maxRadius: number = SIM_CONFIG.HEARTH_RADIUS,
): Hearth | null {
  let best: Hearth | null = null;
  let bestDistSq = maxRadius * maxRadius;
  for (const h of world.hearths) {
    const dSq = (h.x - x) ** 2 + (h.y - y) ** 2;
    if (dSq <= bestDistSq) {
      bestDistSq = dSq;
      best = h;
    }
  }
  return best;
}

export function isValidHearthFormationSpot(
  world: WorldState,
  x: number,
  y: number,
): boolean {
  const worldW = world.cols * world.tileSize;
  const worldH = world.rows * world.tileSize;
  if (x < 36 || y < 36 || x > worldW - 36 || y > worldH - 36) return false;
  if (isWaterAtWorld(world, x, y)) return false;

  // Check spacing against all existing hearths
  for (const h of world.hearths) {
    if (Math.hypot(h.x - x, h.y - y) < SIM_CONFIG.HEARTH_MIN_SPACING) {
      return false;
    }
  }

  // Can we fit under MAX_HEARTHS (or reclaim an empty abandoned hearth)?
  if (world.hearths.length >= SIM_CONFIG.MAX_HEARTHS) {
    const reclaimable = findOldestReclaimableHearth(world);
    if (!reclaimable) return false;
  }

  return true;
}

function findOldestReclaimableHearth(world: WorldState): Hearth | null {
  let oldest: Hearth | null = null;
  for (const h of world.hearths) {
    if (h.storedFood.length > 0) continue;
    if (getHearthReservationCount(world, h.id) > 0) continue;
    if (getHearthStatus(world, h) !== "Abandoned") continue;
    if (!oldest || h.lastMeaningfulUseAt < oldest.lastMeaningfulUseAt) {
      oldest = h;
    }
  }
  return oldest;
}

export function updateHearthAssociation(
  creature: Creature,
  hearth: Hearth,
  simTimeSeconds: number,
  familiarityGain: number,
  usedNow = false,
): HearthAssociation {
  let assoc = creature.hearthAssociations.find((a) => a.hearthId === hearth.id);
  if (assoc) {
    assoc.familiarity = clamp(assoc.familiarity + familiarityGain, 0, 100);
    assoc.lastSeenAt = simTimeSeconds;
    assoc.lastKnownFoodCount = hearth.storedFood.length;
    if (usedNow) assoc.lastUsedAt = simTimeSeconds;
    return assoc;
  }

  if (creature.hearthAssociations.length >= SIM_CONFIG.MAX_HEARTH_ASSOCIATIONS) {
    let weakestIdx = 0;
    let lowest = Infinity;
    for (let i = 0; i < creature.hearthAssociations.length; i++) {
      const a = creature.hearthAssociations[i];
      const score = a.familiarity - (simTimeSeconds - a.lastSeenAt) * 0.02;
      if (score < lowest) {
        lowest = score;
        weakestIdx = i;
      }
    }
    creature.hearthAssociations.splice(weakestIdx, 1);
  }

  assoc = {
    hearthId: hearth.id,
    familiarity: clamp(18 + familiarityGain, 0, 100),
    lastSeenAt: simTimeSeconds,
    lastKnownFoodCount: hearth.storedFood.length,
    lastUsedAt: usedNow ? simTimeSeconds : 0,
  };
  creature.hearthAssociations.push(assoc);
  return assoc;
}

export function getPreferredHearthId(creature: Creature): string | null {
  if (creature.hearthAssociations.length === 0) return null;
  let best = creature.hearthAssociations[0];
  for (const a of creature.hearthAssociations) {
    if (a.familiarity > best.familiarity) best = a;
  }
  return best.hearthId;
}

// --- Atomic Physical Food Transfers ---

/**
 * Atomically transfers one ground FoodItem into creature.carriedFood.
 */
export function pickupGroundFood(
  world: WorldState,
  creature: Creature,
  foodId: string,
): CarriedFood | null {
  if (creature.carriedFood !== null) return null;
  const idx = world.foods.findIndex((f) => f.id === foodId);
  if (idx < 0) return null;

  const [item] = world.foods.splice(idx, 1);
  const now = world.simTimeSeconds;
  const createdAt = Math.max(0, now - item.ageSeconds);
  const carried: CarriedFood = {
    resourceId: item.id,
    source: item.source,
    nutrition: item.nutrition,
    hue: item.hue,
    createdAt,
    pickedUpAt: now,
    expiresAt: createdAt + SIM_CONFIG.STORED_FOOD_LIFETIME_SECONDS,
  };
  creature.carriedFood = carried;
  return carried;
}

/**
 * Atomically drops creature.carriedFood onto valid dry ground, preserving resourceId and lifetime.
 */
export function dropCarriedFood(
  world: WorldState,
  creature: Creature,
): FoodItem | null {
  const carried = creature.carriedFood;
  if (!carried) return null;

  const dry = findNearestLandPoint(world, creature.x, creature.y);
  const ageSeconds = Math.max(0, world.simTimeSeconds - carried.createdAt);
  const groundItem: FoodItem = {
    id: carried.resourceId,
    x: dry.x,
    y: dry.y,
    nutrition: carried.nutrition,
    source: carried.source,
    hue: carried.hue,
    ageSeconds,
  };
  creature.carriedFood = null;
  world.foods.push(groundItem);
  return groundItem;
}

/**
 * Atomically consumes creature.carriedFood directly (e.g., emergency hunger interruption).
 */
export function consumeCarriedFood(creature: Creature): CarriedFood | null {
  const carried = creature.carriedFood;
  if (!carried) return null;
  creature.carriedFood = null;
  creature.hunger = clamp(creature.hunger - carried.nutrition, 0, 100);
  creature.health = clamp(creature.health + 4, 0, 100);
  return carried;
}

function recordHearthContribution(
  hearth: Hearth,
  creatureId: string,
  now: number,
): void {
  const existing = hearth.contributors.find((c) => c.creatureId === creatureId);
  if (existing) {
    existing.depositedCount += 1;
    existing.lastDepositAt = now;
    return;
  }
  if (hearth.contributors.length >= SIM_CONFIG.MAX_HEARTH_CONTRIBUTOR_RECORDS) {
    hearth.contributors.sort((a, b) => a.lastDepositAt - b.lastDepositAt);
    hearth.contributors.shift();
  }
  hearth.contributors.push({
    creatureId,
    depositedCount: 1,
    lastDepositAt: now,
  });
}

/**
 * Atomically deposits creature.carriedFood into an existing Hearth.
 */
export function depositCarriedFoodToHearth(
  world: WorldState,
  creature: Creature,
  hearth: Hearth,
): StoredBerry | null {
  const carried = creature.carriedFood;
  if (!carried) return null;
  if (hearth.storedFood.length >= SIM_CONFIG.HEARTH_CAPACITY) return null;
  if (getTotalStoredFood(world) >= SIM_CONFIG.MAX_TOTAL_STORED_FOOD) return null;

  const now = world.simTimeSeconds;
  const expiresAt =
    carried.expiresAt ?? carried.createdAt + SIM_CONFIG.STORED_FOOD_LIFETIME_SECONDS;

  const stored: StoredBerry = {
    resourceId: carried.resourceId,
    source: carried.source,
    nutrition: carried.nutrition,
    hue: carried.hue,
    createdAt: carried.createdAt,
    depositedAt: now,
    expiresAt,
  };

  creature.carriedFood = null;
  hearth.storedFood.push(stored);
  hearth.lastDepositAt = now;
  hearth.lastMeaningfulUseAt = now;
  hearth.totalDeposited += 1;
  recordHearthContribution(hearth, creature.id, now);

  creature.berriesDeposited += 1;
  updateHearthAssociation(creature, hearth, now, 18, true);

  if (!creature.firstDepositLogged) {
    creature.firstDepositLogged = true;
    addJournalEntry(
      creature,
      now,
      "provisioning",
      `Deposited berries at ${hearth.name} for the first time.`,
    );
  }

  return stored;
}

/**
 * Atomically establishes a new Hearth at (x, y) by depositing creature.carriedFood.
 * Never creates an empty hearth.
 */
export function createHearthWithCarriedFood(
  world: WorldState,
  creature: Creature,
  x: number,
  y: number,
  rng: Rng,
): Hearth | null {
  if (!creature.carriedFood) return null;
  if (getTotalStoredFood(world) >= SIM_CONFIG.MAX_TOTAL_STORED_FOOD) return null;
  if (!isValidHearthFormationSpot(world, x, y)) return null;

  // Reclaim oldest empty abandoned hearth if at cap
  if (world.hearths.length >= SIM_CONFIG.MAX_HEARTHS) {
    const reclaimable = findOldestReclaimableHearth(world);
    if (!reclaimable) return null;
    const idx = world.hearths.findIndex((h) => h.id === reclaimable.id);
    if (idx >= 0) world.hearths.splice(idx, 1);
  }

  const now = world.simTimeSeconds;
  const id = `hearth_${world.nextEntityId}`;
  world.nextEntityId += 1;

  const hearth: Hearth = {
    id,
    name: generateHearthName(rng),
    x,
    y,
    createdAt: now,
    createdById: creature.id,
    storedFood: [],
    lastDepositAt: now,
    lastConsumptionAt: 0,
    lastMeaningfulUseAt: now,
    totalDeposited: 0,
    totalConsumed: 0,
    totalSpoiled: 0,
    contributors: [],
  };

  const deposited = depositCarriedFoodToHearth(world, creature, hearth);
  if (!deposited) return null;

  world.hearths.push(hearth);

  if (!creature.firstHearthEstablishedLogged) {
    creature.firstHearthEstablishedLogged = true;
    addJournalEntry(
      creature,
      now,
      "hearth",
      `Established a new hearth (${hearth.name}) by storing berries.`,
    );
  }

  return hearth;
}

/**
 * Atomically consumes the oldest valid StoredBerry from a Hearth.
 */
export function consumeHearthFood(
  world: WorldState,
  creature: Creature,
  hearth: Hearth,
): StoredBerry | null {
  if (hearth.storedFood.length === 0) return null;

  // Oldest valid berry first (earliest expiresAt)
  let oldestIdx = 0;
  for (let i = 1; i < hearth.storedFood.length; i++) {
    if (hearth.storedFood[i].expiresAt < hearth.storedFood[oldestIdx].expiresAt) {
      oldestIdx = i;
    }
  }

  const [berry] = hearth.storedFood.splice(oldestIdx, 1);
  const now = world.simTimeSeconds;
  hearth.lastConsumptionAt = now;
  hearth.lastMeaningfulUseAt = now;
  hearth.totalConsumed += 1;

  creature.hunger = clamp(creature.hunger - berry.nutrition, 0, 100);
  creature.health = clamp(creature.health + 4, 0, 100);
  creature.berriesConsumedFromHearths += 1;

  updateHearthAssociation(creature, hearth, now, 14, true);

  return berry;
}

/**
 * Updates stored food spoilage across all hearths using simulation time.
 */
export function updateHearthsAndSpoilage(world: WorldState): void {
  const now = world.simTimeSeconds;
  for (const h of world.hearths) {
    for (let i = h.storedFood.length - 1; i >= 0; i--) {
      if (h.storedFood[i].expiresAt <= now) {
        h.storedFood.splice(i, 1);
        h.totalSpoiled += 1;
      }
    }
  }
}

export function renameHearth(
  world: WorldState,
  hearthId: string,
  rawName: string,
): { ok: boolean; name?: string } {
  const cleaned = rawName.trim().replace(/\s+/g, " ").slice(0, 22);
  if (!cleaned) return { ok: false };
  const h = world.hearths.find((item) => item.id === hearthId);
  if (!h) return { ok: false };
  h.name = cleaned;
  return { ok: true, name: cleaned };
}
