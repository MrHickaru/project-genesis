import { SIM_CONFIG } from "./config.ts";
import { addJournalEntry } from "./memory.ts";
import { clamp } from "./prng.ts";
import { Creature, SocialBond, WorldState } from "./types.ts";

export function isBiologicalFamily(a: Creature, bId: string): boolean {
  return a.parentIds.includes(bId);
}

export function getSocialBond(
  creature: Creature,
  targetId: string,
): SocialBond | undefined {
  return creature.socialBonds.find((b) => b.targetId === targetId);
}

function bondRetentionScore(creature: Creature, bond: SocialBond): number {
  const isProtected =
    bond.isFamily || creature.primaryCaregiverId === bond.targetId;
  const base = bond.familiarity * 0.4 + bond.attachment * 0.6;
  return isProtected ? base + 1000 : base;
}

export function upsertSocialBond(
  creature: Creature,
  targetId: string,
  now: number,
  isFamily: boolean,
): SocialBond {
  const existing = getSocialBond(creature, targetId);
  if (existing) {
    if (isFamily) existing.isFamily = true;
    return existing;
  }

  if (creature.socialBonds.length >= SIM_CONFIG.MAX_SOCIAL_BONDS) {
    let evictIdx = -1;
    let lowestScore = Infinity;
    for (let i = 0; i < creature.socialBonds.length; i++) {
      const b = creature.socialBonds[i];
      const protectedBond =
        b.isFamily || creature.primaryCaregiverId === b.targetId;
      if (protectedBond) continue;
      const score = bondRetentionScore(creature, b);
      if (score < lowestScore) {
        lowestScore = score;
        evictIdx = i;
      }
    }
    if (evictIdx >= 0) {
      creature.socialBonds.splice(evictIdx, 1);
    } else {
      // Fallback: if all bonds are protected, drop the weakest overall
      let weakestIdx = 0;
      let weakest = Infinity;
      for (let i = 0; i < creature.socialBonds.length; i++) {
        const score =
          creature.socialBonds[i].familiarity * 0.4 +
          creature.socialBonds[i].attachment * 0.6;
        if (score < weakest) {
          weakest = score;
          weakestIdx = i;
        }
      }
      creature.socialBonds.splice(weakestIdx, 1);
    }
  }

  const created: SocialBond = {
    targetId,
    familiarity: 0,
    attachment: 0,
    sharedTimeSeconds: 0,
    lastEncounterAt: now,
    isFamily,
  };
  creature.socialBonds.push(created);
  return created;
}

/**
 * Establishes initial biological parent-offspring attachment at birth.
 * Does NOT transfer spatial memories.
 */
export function initializeParentOffspringBonds(
  child: Creature,
  parentA: Creature,
  parentB: Creature,
  now: number,
): void {
  const distA = Math.hypot(parentA.x - child.x, parentA.y - child.y);
  const distB = Math.hypot(parentB.x - child.x, parentB.y - child.y);
  const primary = distA <= distB ? parentA : parentB;
  const secondary = primary === parentA ? parentB : parentA;

  child.primaryCaregiverId = primary.id;

  const bPrimary = upsertSocialBond(child, primary.id, now, true);
  bPrimary.familiarity = 48;
  bPrimary.attachment = SIM_CONFIG.YOUNG_PRIMARY_CAREGIVER_INIT;
  bPrimary.strongLogged = true;

  const bSecondary = upsertSocialBond(child, secondary.id, now, true);
  bSecondary.familiarity = 34;
  bSecondary.attachment = SIM_CONFIG.YOUNG_OTHER_PARENT_INIT;

  const pAtoChild = upsertSocialBond(parentA, child.id, now, true);
  pAtoChild.familiarity = 42;
  pAtoChild.attachment = SIM_CONFIG.PARENT_OFFSPRING_INIT;

  const pBtoChild = upsertSocialBond(parentB, child.id, now, true);
  pBtoChild.familiarity = 42;
  pBtoChild.attachment = SIM_CONFIG.PARENT_OFFSPRING_INIT;

  addJournalEntry(
    child,
    now,
    "attachment",
    `Formed an initial bond with caregiver ${primary.name}.`,
  );
}

/**
 * Normalizes developmental progress through the Young stage (0 = newborn, 1 = adult+).
 */
export function getDevelopmentalProgress(creature: Creature): number {
  const ageDays = creature.ageSeconds / SIM_CONFIG.DAY_SECONDS;
  return clamp(ageDays / SIM_CONFIG.ADULT_AGE_DAYS, 0, 1);
}

/**
 * Updates local social perception, familiarity, attachment, caregiver validity,
 * and bond decay at fixed simulation intervals.
 */
export function updateWorldSocialBonds(
  world: WorldState,
  socialDt: number,
): void {
  const now = world.simTimeSeconds;
  const living = world.creatures.filter((c) => c.alive);
  const livingById = new Map<string, Creature>();
  for (const c of living) {
    livingById.set(c.id, c);
  }

  // Track which targets each creature encountered during this update
  const encounteredMap = new Map<string, Set<string>>();
  for (const c of living) {
    encounteredMap.set(c.id, new Set<string>());
  }

  // 1. Pairwise local perception within SOCIAL_PERCEPTION_RADIUS
  const radiusSq = SIM_CONFIG.SOCIAL_PERCEPTION_RADIUS ** 2;
  for (let i = 0; i < living.length; i++) {
    const a = living[i];
    for (let j = i + 1; j < living.length; j++) {
      const b = living[j];
      const dSq = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
      if (dSq > radiusSq) continue;

      encounteredMap.get(a.id)!.add(b.id);
      encounteredMap.get(b.id)!.add(a.id);

      const familyAB = isBiologicalFamily(a, b.id) || isBiologicalFamily(b, a.id);
      const bondAB = upsertSocialBond(a, b.id, now, familyAB);
      const bondBA = upsertSocialBond(b, a.id, now, familyAB);

      const bothCalm = a.affect.stress < 48 && b.affect.stress < 48;
      const bothResting = a.activity === "Resting" && b.activity === "Resting";

      const updateOneDirection = (
        self: Creature,
        other: Creature,
        bond: SocialBond,
      ) => {
        bond.sharedTimeSeconds += socialDt;
        bond.lastEncounterAt = now;
        bond.familiarity = clamp(
          bond.familiarity + SIM_CONFIG.FAMILIARITY_GAIN_PER_SEC * socialDt,
          0,
          100,
        );

        let attachRate = bothCalm
          ? SIM_CONFIG.ATTACHMENT_GAIN_CALM_PER_SEC
          : SIM_CONFIG.ATTACHMENT_GAIN_CALM_PER_SEC * 0.25;
        if (bothResting) attachRate += SIM_CONFIG.ATTACHMENT_GAIN_REST_BONUS;
        if (
          self.primaryCaregiverId === other.id ||
          other.primaryCaregiverId === self.id
        ) {
          attachRate += SIM_CONFIG.ATTACHMENT_GAIN_CAREGIVER_BONUS;
        }
        // Familiarity gates deep attachment slightly
        if (bond.familiarity < 12) attachRate *= 0.35;

        bond.attachment = clamp(bond.attachment + attachRate * socialDt, 0, 100);

        if (!bond.familiarLogged && bond.familiarity >= 40) {
          bond.familiarLogged = true;
          addJournalEntry(
            self,
            now,
            "familiarity",
            `Became familiar with ${other.name}.`,
          );
        }
        if (!bond.strongLogged && bond.attachment >= 65) {
          bond.strongLogged = true;
          addJournalEntry(
            self,
            now,
            "attachment",
            `Developed a strong attachment to ${other.name}.`,
          );
        }
      };

      updateOneDirection(a, b, bondAB);
      updateOneDirection(b, a, bondBA);
    }
  }

  // 2. Caregiver cleanup, orphan re-anchoring, and stale bond decay
  for (const c of living) {
    if (c.primaryCaregiverId && !livingById.has(c.primaryCaregiverId)) {
      const oldId = c.primaryCaregiverId;
      const oldName = world.lineage[oldId]?.name ?? "caregiver";
      c.primaryCaregiverId = null;
      if (c.socialTargetId === oldId) {
        c.socialTargetId = null;
      }
      if (getDevelopmentalProgress(c) < 1) {
        c.affect.stress = clamp(c.affect.stress + 8, 0, 100);
        addJournalEntry(
          c,
          now,
          "separation",
          `Lost proximity to caregiver ${oldName}.`,
        );
      }
    }

    if (c.socialTargetId && !livingById.has(c.socialTargetId)) {
      c.socialTargetId = null;
    }

    // Orphaned young creature may gradually accept a locally encountered familiar adult
    if (!c.primaryCaregiverId && getDevelopmentalProgress(c) < 0.85) {
      const nearbyIds = encounteredMap.get(c.id)!;
      let bestAdult: Creature | null = null;
      let bestScore = 38;
      for (const otherId of nearbyIds) {
        const other = livingById.get(otherId);
        if (!other || getDevelopmentalProgress(other) < 1) continue;
        const bond = getSocialBond(c, otherId);
        if (!bond) continue;
        const score = bond.familiarity * 0.5 + bond.attachment * 0.5;
        if (bond.familiarity >= 42 && score > bestScore) {
          bestScore = score;
          bestAdult = other;
        }
      }
      if (bestAdult) {
        c.primaryCaregiverId = bestAdult.id;
        addJournalEntry(
          c,
          now,
          "attachment",
          `Began following familiar elder ${bestAdult.name}.`,
        );
      }
    }

    const encountered = encounteredMap.get(c.id)!;
    for (let i = c.socialBonds.length - 1; i >= 0; i--) {
      const bond = c.socialBonds[i];
      if (encountered.has(bond.targetId)) continue;

      const timeApart = now - bond.lastEncounterAt;
      if (timeApart > SIM_CONFIG.SOCIAL_STALE_AFTER_SEC) {
        bond.familiarity = Math.max(
          0,
          bond.familiarity - SIM_CONFIG.FAMILIARITY_DECAY_PER_SEC * socialDt,
        );
        bond.attachment = Math.max(
          0,
          bond.attachment - SIM_CONFIG.ATTACHMENT_DECAY_PER_SEC * socialDt,
        );
      }

      const targetAlive = livingById.has(bond.targetId);
      const isProtected =
        (bond.isFamily || c.primaryCaregiverId === bond.targetId) && targetAlive;
      if (!isProtected && bond.familiarity < 2.5 && bond.attachment < 2.5) {
        c.socialBonds.splice(i, 1);
      }
    }
  }
}

export interface SocialAffectDelta {
  comfortPerSec: number;
  stressPerSec: number;
}

/**
 * Computes bounded, non-recursive social comfort & distress modifiers
 * from nearby companions and caregiver separation.
 */
export function computeSocialAffectDelta(
  world: WorldState,
  creature: Creature,
): SocialAffectDelta {
  let comfortPerSec = 0;
  let stressPerSec = 0;

  let strongestCalmScore = 0;
  let maxWitnessedDistress = 0;
  let caregiverDist: number | null = null;

  const percRadiusSq = SIM_CONFIG.SOCIAL_PERCEPTION_RADIUS ** 2;
  const witnessRadiusSq = SIM_CONFIG.WITNESSED_DISTRESS_RADIUS ** 2;

  for (const other of world.creatures) {
    if (!other.alive || other.id === creature.id) continue;
    const dSq = (other.x - creature.x) ** 2 + (other.y - creature.y) ** 2;
    if (dSq > percRadiusSq) continue;

    if (other.id === creature.primaryCaregiverId) {
      caregiverDist = Math.sqrt(dSq);
    }

    const bond = getSocialBond(creature, other.id);
    if (!bond) continue;

    const otherPhysicallyDistressed =
      other.hunger >= 80 || other.thirst >= 80 || other.health < 40;

    if (!otherPhysicallyDistressed && (bond.familiarity >= 28 || bond.attachment >= 24)) {
      const score = clamp((bond.familiarity * 0.4 + bond.attachment * 0.6) / 100, 0, 1);
      if (score > strongestCalmScore) {
        strongestCalmScore = score;
      }
    }

    // Witnessed physical distress in a strongly attached nearby companion
    if (
      dSq <= witnessRadiusSq &&
      otherPhysicallyDistressed &&
      bond.attachment >= 55
    ) {
      const weight = clamp((bond.attachment - 40) / 60, 0.2, 1);
      if (weight > maxWitnessedDistress) {
        maxWitnessedDistress = weight;
      }
    }
  }

  if (strongestCalmScore > 0) {
    comfortPerSec += strongestCalmScore * SIM_CONFIG.SOCIAL_COMFORT_MAX_BONUS;
    stressPerSec -= strongestCalmScore * SIM_CONFIG.SOCIAL_STRESS_RELIEF_MAX;
  }

  if (maxWitnessedDistress > 0) {
    stressPerSec += maxWitnessedDistress * SIM_CONFIG.WITNESSED_DISTRESS_STRESS_MAX;
  }

  // Young separation stress when caregiver is outside local range
  const dev = getDevelopmentalProgress(creature);
  if (dev < 1 && creature.primaryCaregiverId && caregiverDist === null) {
    const caregiverAlive = world.creatures.some(
      (c) => c.alive && c.id === creature.primaryCaregiverId,
    );
    if (caregiverAlive) {
      stressPerSec += SIM_CONFIG.SEPARATION_STRESS_RATE * (1 - dev * 0.7);
    }
  } else if (
    dev < 1 &&
    caregiverDist !== null &&
    caregiverDist > SIM_CONFIG.CAREGIVER_SEPARATION_DIST
  ) {
    stressPerSec += SIM_CONFIG.SEPARATION_STRESS_RATE * 0.5 * (1 - dev * 0.7);
  }

  return { comfortPerSec, stressPerSec };
}

/**
 * Applies a bounded, temporary response to nearby strongly attached companions
 * who locally witness a creature's death. Distant creatures are unaffected.
 */
export function notifyWitnessedLoss(
  world: WorldState,
  deceased: Creature,
): void {
  const now = world.simTimeSeconds;
  const radiusSq = SIM_CONFIG.WITNESSED_LOSS_RADIUS ** 2;

  for (const observer of world.creatures) {
    if (!observer.alive || observer.id === deceased.id) continue;
    const dSq = (observer.x - deceased.x) ** 2 + (observer.y - deceased.y) ** 2;
    if (dSq > radiusSq) continue;

    const bond = getSocialBond(observer, deceased.id);
    if (!bond || bond.attachment < 45) continue;

    const scale = clamp(bond.attachment / 100, 0.45, 1);
    observer.affect.stress = clamp(
      observer.affect.stress + SIM_CONFIG.WITNESSED_LOSS_STRESS * scale,
      0,
      100,
    );
    observer.affect.comfort = clamp(
      observer.affect.comfort - SIM_CONFIG.WITNESSED_LOSS_COMFORT_DROP * scale,
      0,
      100,
    );

    addJournalEntry(
      observer,
      now,
      "loss",
      `Witnessed the passing of companion ${deceased.name}.`,
    );
  }
}
