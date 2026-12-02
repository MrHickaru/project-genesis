import { SIM_CONFIG } from "./config.ts";
import { clamp } from "./prng.ts";
import {
  Creature,
  JournalEntry,
  JournalKind,
  MemoryCategory,
  SpatialMemory,
} from "./types.ts";

export function addJournalEntry(
  creature: Creature,
  timeSeconds: number,
  kind: JournalKind,
  text: string,
): void {
  const entry: JournalEntry = { timeSeconds, kind, text };
  creature.journal.unshift(entry);
  if (creature.journal.length > SIM_CONFIG.MAX_JOURNAL_ENTRIES) {
    creature.journal.length = SIM_CONFIG.MAX_JOURNAL_ENTRIES;
  }
}

function memoryScore(mem: SpatialMemory): number {
  return mem.strength * (0.4 + 0.6 * mem.reliability);
}

function categoryLabel(category: MemoryCategory): string {
  switch (category) {
    case "food":
      return "food clearing";
    case "water":
      return "water edge";
    case "restorative":
      return "peaceful resting spot";
    case "distress":
      return "place of hardship";
  }
}

function evictWeakestMemoryIfNeeded(creature: Creature): void {
  if (creature.memories.length < SIM_CONFIG.MAX_MEMORIES) return;
  let weakestIdx = 0;
  let lowestScore = Infinity;
  for (let i = 0; i < creature.memories.length; i++) {
    const s = memoryScore(creature.memories[i]);
    if (s < lowestScore) {
      lowestScore = s;
      weakestIdx = i;
    }
  }
  creature.memories.splice(weakestIdx, 1);
}

/**
 * Reinforces a spatial memory from direct personal experience near (x, y),
 * merging with an existing nearby memory of the same category or creating a new entry.
 * If merging into a socially observed memory, marks it personally verified while
 * preserving original provenance.
 */
export function reinforceMemory(
  creature: Creature,
  category: MemoryCategory,
  x: number,
  y: number,
  simTimeSeconds: number,
  strengthBoost: number,
  wasReturnVisit = false,
  resolveName?: (id: string) => string | undefined,
): SpatialMemory {
  let nearby: SpatialMemory | null = null;
  let nearestDist: number = SIM_CONFIG.MEMORY_MERGE_RADIUS;

  for (const mem of creature.memories) {
    if (mem.category !== category) continue;
    const d = Math.hypot(mem.x - x, mem.y - y);
    if (d <= nearestDist) {
      nearestDist = d;
      nearby = mem;
    }
  }

  if (nearby) {
    nearby.x = nearby.x * 0.84 + x * 0.16;
    nearby.y = nearby.y * 0.84 + y * 0.16;
    nearby.experiences += 1;
    if (wasReturnVisit) {
      nearby.visitCount += 1;
    }

    const wasUnverifiedObserved =
      nearby.origin === "observed" && !nearby.personallyVerified;
    if (wasUnverifiedObserved) {
      nearby.personallyVerified = true;
      const sourceName =
        nearby.learnedFromId && resolveName
          ? resolveName(nearby.learnedFromId)
          : undefined;
      addJournalEntry(
        creature,
        simTimeSeconds,
        "verified",
        sourceName
          ? `Personally verified a ${categoryLabel(category)} learned from ${sourceName}.`
          : `Personally verified a remembered ${categoryLabel(category)}.`,
      );
    } else if (!nearby.personallyVerified) {
      nearby.personallyVerified = true;
    }

    nearby.strength = clamp(
      nearby.strength + strengthBoost * (1 - nearby.strength * 0.45),
      0.08,
      1,
    );
    nearby.reliability = clamp(
      nearby.reliability + (1 - nearby.reliability) * 0.35,
      0.1,
      1,
    );
    nearby.lastReinforcedAt = simTimeSeconds;
    nearby.cooldownUntil = 0;

    if (
      !nearby.milestoneLogged &&
      nearby.experiences >= SIM_CONFIG.MEMORY_STRONG_EXPERIENCES &&
      (category === "food" || category === "water" || category === "restorative")
    ) {
      nearby.milestoneLogged = true;
      addJournalEntry(
        creature,
        simTimeSeconds,
        "habit",
        `Formed a strong habit around a ${categoryLabel(category)} (${nearby.experiences} visits).`,
      );
    }

    return nearby;
  }

  evictWeakestMemoryIfNeeded(creature);

  const created: SpatialMemory = {
    id: `mem_${Math.round(simTimeSeconds * 20)}_${creature.memories.length}_${Math.round(x)}`,
    category,
    x,
    y,
    strength: clamp(0.38 + strengthBoost * 0.5, 0.25, 0.88),
    reliability: category === "distress" ? 0.75 : 0.85,
    experiences: 1,
    visitCount: wasReturnVisit ? 1 : 0,
    lastReinforcedAt: simTimeSeconds,
    createdAt: simTimeSeconds,
    cooldownUntil: 0,
    milestoneLogged: false,
    origin: "personal",
    learnedAt: simTimeSeconds,
    personallyVerified: true,
  };
  creature.memories.push(created);

  if (category === "food") {
    addJournalEntry(
      creature,
      simTimeSeconds,
      "discovery",
      "Discovered nourishment in a new spot.",
    );
  } else if (category === "water") {
    addJournalEntry(
      creature,
      simTimeSeconds,
      "discovery",
      "Found a freshwater edge to drink from.",
    );
  }

  return created;
}

/**
 * Records or weakly reinforces a spatial memory from observing another creature
 * actually consume food or water locally. Never downgrades stronger personal memories,
 * and caps unverified reliability below personal certainty.
 */
export function observeResourceMemory(
  observer: Creature,
  category: "food" | "water",
  x: number,
  y: number,
  demonstratorId: string,
  demonstratorName: string,
  simTimeSeconds: number,
  learningWeight: number,
): { created: boolean; memory: SpatialMemory | null } {
  const bucketX = Math.round(x / 40);
  const bucketY = Math.round(y / 40);
  const dedupKey = `${demonstratorId}:${category}:${bucketX}:${bucketY}`;

  // Prune expired dedup keys and check cooldown
  for (let i = observer.recentObservations.length - 1; i >= 0; i--) {
    if (
      simTimeSeconds - observer.recentObservations[i].at >=
      SIM_CONFIG.OBSERVATION_DEDUP_COOLDOWN
    ) {
      observer.recentObservations.splice(i, 1);
    }
  }
  if (observer.recentObservations.some((e) => e.key === dedupKey)) {
    return { created: false, memory: null };
  }

  observer.recentObservations.push({ key: dedupKey, at: simTimeSeconds });
  if (observer.recentObservations.length > SIM_CONFIG.MAX_OBSERVATION_KEYS) {
    observer.recentObservations.shift();
  }

  let nearby: SpatialMemory | null = null;
  let nearestDist: number = SIM_CONFIG.MEMORY_MERGE_RADIUS;
  for (const mem of observer.memories) {
    if (mem.category !== category) continue;
    const d = Math.hypot(mem.x - x, mem.y - y);
    if (d <= nearestDist) {
      nearestDist = d;
      nearby = mem;
    }
  }

  if (nearby) {
    // Never weaken an existing personally verified memory
    if (nearby.personallyVerified) {
      return { created: false, memory: nearby };
    }
    nearby.x = nearby.x * 0.85 + x * 0.15;
    nearby.y = nearby.y * 0.85 + y * 0.15;
    nearby.experiences += 1;
    nearby.strength = clamp(
      nearby.strength + 0.08 * learningWeight,
      0.1,
      0.72,
    );
    nearby.reliability = clamp(
      nearby.reliability + 0.09 * learningWeight,
      0.15,
      SIM_CONFIG.OBSERVED_UNVERIFIED_RELIABILITY_CAP,
    );
    nearby.lastReinforcedAt = simTimeSeconds;
    return { created: false, memory: nearby };
  }

  evictWeakestMemoryIfNeeded(observer);

  const initStrength = clamp(
    SIM_CONFIG.OBSERVED_STRENGTH_INIT * (0.7 + 0.45 * learningWeight),
    0.18,
    0.42,
  );
  const initReliability = clamp(
    SIM_CONFIG.OBSERVED_RELIABILITY_INIT * (0.75 + 0.4 * learningWeight),
    0.22,
    0.5,
  );

  const mem: SpatialMemory = {
    id: `mem_${Math.round(simTimeSeconds * 20)}_${observer.memories.length}_${Math.round(x)}`,
    category,
    x,
    y,
    strength: initStrength,
    reliability: initReliability,
    experiences: 1,
    visitCount: 0,
    lastReinforcedAt: simTimeSeconds,
    createdAt: simTimeSeconds,
    cooldownUntil: 0,
    milestoneLogged: false,
    origin: "observed",
    learnedFromId: demonstratorId,
    learnedAt: simTimeSeconds,
    personallyVerified: false,
  };
  observer.memories.push(mem);

  addJournalEntry(
    observer,
    simTimeSeconds,
    "social_learn",
    `Learned a ${categoryLabel(category)} by observing ${demonstratorName}.`,
  );

  return { created: true, memory: mem };
}

/**
 * Reduces reliability when a creature returns to a remembered resource and finds nothing.
 */
export function markMemoryDepleted(
  creature: Creature,
  memoryId: string,
  simTimeSeconds: number,
): void {
  const mem = creature.memories.find((m) => m.id === memoryId);
  if (!mem) return;

  const prevReliability = mem.reliability;
  mem.visitCount += 1;
  mem.reliability = clamp(
    mem.reliability * SIM_CONFIG.MEMORY_EMPTY_RELIABILITY_MULT -
      SIM_CONFIG.MEMORY_EMPTY_PENALTY,
    0.04,
    1,
  );
  mem.strength = clamp(mem.strength * 0.86, 0.05, 1);
  mem.cooldownUntil = simTimeSeconds + SIM_CONFIG.MEMORY_RETRY_COOLDOWN_SEC;

  if (prevReliability >= 0.4 && mem.reliability < 0.4) {
    addJournalEntry(
      creature,
      simTimeSeconds,
      "depleted",
      `Returned to a remembered ${categoryLabel(mem.category)} and found it depleted.`,
    );
  }
}

/**
 * Gradually decays all memories and removes forgotten ones.
 */
export function decayCreatureMemories(creature: Creature, dt: number): void {
  for (let i = creature.memories.length - 1; i >= 0; i--) {
    const mem = creature.memories[i];
    const rate =
      mem.category === "distress"
        ? SIM_CONFIG.MEMORY_DISTRESS_DECAY_PER_SEC
        : SIM_CONFIG.MEMORY_DECAY_PER_SEC;
    mem.strength -= rate * dt;
    if (mem.strength < SIM_CONFIG.MEMORY_FORGET_THRESHOLD) {
      creature.memories.splice(i, 1);
    }
  }
}

/**
 * Selects the best remembered location for a given category, weighing
 * strength, reliability, travel distance, local distress avoidance, and mild crowding.
 */
export function selectBestMemory(
  creature: Creature,
  category: MemoryCategory,
  simTimeSeconds: number,
  livingCreatures?: readonly Creature[],
): SpatialMemory | null {
  let best: SpatialMemory | null = null;
  let bestUtility = 0.08;

  const distressMemories = creature.memories.filter(
    (m) => m.category === "distress",
  );

  for (const mem of creature.memories) {
    if (mem.category !== category) continue;
    if (mem.cooldownUntil > simTimeSeconds) continue;
    if (mem.reliability < 0.16) continue;

    const dist = Math.hypot(mem.x - creature.x, mem.y - creature.y);
    if (dist < SIM_CONFIG.MEMORY_ARRIVE_RADIUS) continue;

    const travelFactor = 1 / (1 + dist / 320);

    let dangerPenalty = 1;
    for (const dm of distressMemories) {
      const dDist = Math.hypot(dm.x - mem.x, dm.y - mem.y);
      if (dDist < 90) {
        dangerPenalty *= 1 - 0.35 * dm.strength;
      }
    }

    let crowdingFactor = 1;
    if (livingCreatures && livingCreatures.length > 3) {
      const crowdRadiusSq = SIM_CONFIG.CROWDING_PENALTY_RADIUS ** 2;
      let nearbyCount = 0;
      for (const other of livingCreatures) {
        if (!other.alive || other.id === creature.id) continue;
        if ((other.x - mem.x) ** 2 + (other.y - mem.y) ** 2 <= crowdRadiusSq) {
          nearbyCount += 1;
        }
      }
      if (nearbyCount >= 3) {
        crowdingFactor =
          1 / (1 + (nearbyCount - 2) * SIM_CONFIG.CROWDING_PENALTY_WEIGHT);
      }
    }

    const utility =
      mem.strength *
      (0.25 + 0.75 * mem.reliability) *
      travelFactor *
      dangerPenalty *
      crowdingFactor;

    if (utility > bestUtility) {
      bestUtility = utility;
      best = mem;
    }
  }

  return best;
}

/**
 * Computes a short repulsion vector steering away from strong nearby distress memories
 * when wandering calmly without urgent needs.
 */
export function getDistressRepulsionAngle(
  creature: Creature,
): { x: number; y: number } | null {
  let rx = 0;
  let ry = 0;
  let totalWeight = 0;

  for (const mem of creature.memories) {
    if (mem.category !== "distress") continue;
    const dx = creature.x - mem.x;
    const dy = creature.y - mem.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 1 && dist < 110) {
      const w = ((110 - dist) / 110) * mem.strength;
      rx += (dx / dist) * w;
      ry += (dy / dist) * w;
      totalWeight += w;
    }
  }

  if (totalWeight <= 0.05) return null;
  return { x: rx / totalWeight, y: ry / totalWeight };
}
