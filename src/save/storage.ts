import { createInitialAffect } from "../sim/affect.ts";
import { SIM_CONFIG } from "../sim/config.ts";
import { clamp } from "../sim/prng.ts";
import {
  Creature,
  Hearth,
  SaveFileV1,
  SaveFileV2,
  SaveFileV3,
  SaveFileV4,
  SaveFileV5,
  SocialBond,
  SpatialMemory,
  WorldState,
} from "../sim/types.ts";
import { createInitialWeather, getCurrentSeason } from "../sim/weather.ts";

const PRIMARY_SAVE_KEY = "project_genesis_save_v1";
const BACKUP_SAVE_KEY = "project_genesis_backup_v1";
const PHASE1_MIGRATION_BACKUP_KEY = "project_genesis_backup_phase1_v1";
const PHASE2_MIGRATION_BACKUP_KEY = "project_genesis_backup_phase2_v2";
const PHASE3_MIGRATION_BACKUP_KEY = "project_genesis_backup_phase3_v3";
const PHASE4_MIGRATION_BACKUP_KEY = "project_genesis_backup_phase4_v4";

export function serializeWorld(world: WorldState): SaveFileV5 {
  const cloned = structuredClone(world);
  // Do not persist transient claims or reservations
  cloned.resourceClaims = [];
  cloned.depositReservations = [];
  return {
    schemaVersion: SIM_CONFIG.SAVE_SCHEMA_VERSION,
    savedAtIso: new Date().toISOString(),
    world: cloned,
  };
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null;
}

function migrateCreatureV1ToV2(rawCreature: Creature): Creature {
  const c = rawCreature as Creature & Partial<Creature>;
  return {
    ...c,
    motivation: c.motivation ?? "Wandering the valley",
    targetMemoryId: c.targetMemoryId ?? null,
    affect: c.affect ?? createInitialAffect(),
    memories: Array.isArray(c.memories) ? c.memories : [],
    journal:
      Array.isArray(c.journal) && c.journal.length > 0
        ? c.journal
        : [
            {
              timeSeconds: c.birthTimeSeconds ?? 0,
              kind: "birth",
              text:
                c.parentIds && c.parentIds.length > 0
                  ? `Born into the valley (Gen ${c.generation}).`
                  : "Awakened as a first-born being.",
            },
          ],
  };
}

function migrateMemoryToV3(rawMem: SpatialMemory): SpatialMemory {
  const m = rawMem as SpatialMemory & Partial<SpatialMemory>;
  return {
    ...m,
    strength: clamp(typeof m.strength === "number" ? m.strength : 0.4, 0.05, 1),
    reliability: clamp(
      typeof m.reliability === "number" ? m.reliability : 0.7,
      0.04,
      1,
    ),
    origin: m.origin ?? "legacy",
    learnedFromId: m.origin === "observed" ? m.learnedFromId : undefined,
    learnedAt: typeof m.learnedAt === "number" ? m.learnedAt : m.createdAt ?? 0,
    personallyVerified:
      typeof m.personallyVerified === "boolean" ? m.personallyVerified : true,
  };
}

function normalizeBond(rawBond: SocialBond, now: number): SocialBond | null {
  if (!isRecord(rawBond) || typeof rawBond.targetId !== "string") return null;
  return {
    targetId: rawBond.targetId,
    familiarity: clamp(
      typeof rawBond.familiarity === "number" ? rawBond.familiarity : 0,
      0,
      100,
    ),
    attachment: clamp(
      typeof rawBond.attachment === "number" ? rawBond.attachment : 0,
      0,
      100,
    ),
    sharedTimeSeconds: Math.max(
      0,
      typeof rawBond.sharedTimeSeconds === "number"
        ? rawBond.sharedTimeSeconds
        : 0,
    ),
    lastEncounterAt:
      typeof rawBond.lastEncounterAt === "number"
        ? rawBond.lastEncounterAt
        : now,
    isFamily: Boolean(rawBond.isFamily),
    familiarLogged: Boolean(rawBond.familiarLogged),
    strongLogged: Boolean(rawBond.strongLogged),
  };
}

function migrateCreatureV2ToV3(
  rawCreature: Creature,
  world: WorldState,
): Creature {
  const c = rawCreature as Creature & Partial<Creature>;
  const now = world.simTimeSeconds ?? 0;

  const memories = Array.isArray(c.memories)
    ? c.memories.slice(0, SIM_CONFIG.MAX_MEMORIES).map(migrateMemoryToV3)
    : [];

  const bonds: SocialBond[] = [];
  if (Array.isArray(c.socialBonds)) {
    for (const rawB of c.socialBonds) {
      const nb = normalizeBond(rawB, now);
      if (nb && nb.targetId !== c.id) bonds.push(nb);
      if (bonds.length >= SIM_CONFIG.MAX_SOCIAL_BONDS) break;
    }
  }

  return {
    ...c,
    memories,
    socialBonds: bonds,
    primaryCaregiverId: c.primaryCaregiverId ?? null,
    socialTargetId: c.socialTargetId ?? null,
    socialCommitTimer:
      typeof c.socialCommitTimer === "number" ? c.socialCommitTimer : 0,
    socialCooldownUntil:
      typeof c.socialCooldownUntil === "number" ? c.socialCooldownUntil : 0,
    parentWaitTimer:
      typeof c.parentWaitTimer === "number" ? c.parentWaitTimer : 0,
    parentWaitCooldownUntil:
      typeof c.parentWaitCooldownUntil === "number"
        ? c.parentWaitCooldownUntil
        : 0,
    recentObservations: Array.isArray(c.recentObservations)
      ? c.recentObservations.slice(-SIM_CONFIG.MAX_OBSERVATION_KEYS)
      : [],
  };
}

function migrateCreatureV3ToV4(rawCreature: Creature): Creature {
  const c = rawCreature as Creature & Partial<Creature>;
  return {
    ...c,
    carriedFood: c.carriedFood ?? null,
    hearthAssociations: Array.isArray(c.hearthAssociations)
      ? c.hearthAssociations.slice(0, SIM_CONFIG.MAX_HEARTH_ASSOCIATIONS)
      : [],
    provisioningTask: c.provisioningTask ?? null,
    provisioningCooldownUntil:
      typeof c.provisioningCooldownUntil === "number"
        ? c.provisioningCooldownUntil
        : 0,
    observedProvisioning: Boolean(c.observedProvisioning),
    berriesDeposited:
      typeof c.berriesDeposited === "number" ? c.berriesDeposited : 0,
    berriesConsumedFromHearths:
      typeof c.berriesConsumedFromHearths === "number"
        ? c.berriesConsumedFromHearths
        : 0,
    firstDepositLogged: Boolean(c.firstDepositLogged),
    firstHearthEstablishedLogged: Boolean(c.firstHearthEstablishedLogged),
  };
}

function validateResourceOwnershipUniqueness(world: WorldState): string | null {
  const seen = new Set<string>();
  for (const f of world.foods) {
    if (!f || typeof f.id !== "string") return "Ground food item missing valid id.";
    if (seen.has(f.id)) return `Duplicate physical food resource ID: ${f.id}`;
    seen.add(f.id);
  }
  for (const c of world.creatures) {
    if (c.carriedFood) {
      const id = c.carriedFood.resourceId;
      if (typeof id !== "string") return "Carried food missing resourceId.";
      if (seen.has(id)) return `Duplicate physical food resource ID: ${id}`;
      seen.add(id);
    }
  }
  for (const h of world.hearths) {
    if (!Array.isArray(h.storedFood)) return `Hearth ${h.id} has invalid storedFood.`;
    for (const b of h.storedFood) {
      if (typeof b.resourceId !== "string") return "Stored berry missing resourceId.";
      if (seen.has(b.resourceId)) {
        return `Duplicate physical food resource ID: ${b.resourceId}`;
      }
      seen.add(b.resourceId);
    }
  }
  return null;
}

function sanitizeWorldReferences(world: WorldState): void {
  const livingIds = new Set(
    world.creatures.filter((c) => c.alive).map((c) => c.id),
  );
  const hearthIds = new Set(world.hearths.map((h) => h.id));

  for (const c of world.creatures) {
    if (c.primaryCaregiverId && !livingIds.has(c.primaryCaregiverId)) {
      c.primaryCaregiverId = null;
    }
    if (c.socialTargetId && !livingIds.has(c.socialTargetId)) {
      c.socialTargetId = null;
    }
    c.socialBonds = c.socialBonds.filter(
      (b) => livingIds.has(b.targetId) || world.lineage[b.targetId] !== undefined,
    );
    c.hearthAssociations = c.hearthAssociations.filter((a) =>
      hearthIds.has(a.hearthId),
    );
    if (
      c.provisioningTask?.targetHearthId &&
      !hearthIds.has(c.provisioningTask.targetHearthId)
    ) {
      c.provisioningTask.targetHearthId = null;
    }
  }
  world.resourceClaims = [];
  world.depositReservations = [];
}

function migrateV1ToV2(saveV1: SaveFileV1, rawJson: string): SaveFileV2 {
  try {
    if (
      typeof localStorage !== "undefined" &&
      !localStorage.getItem(PHASE1_MIGRATION_BACKUP_KEY)
    ) {
      localStorage.setItem(PHASE1_MIGRATION_BACKUP_KEY, rawJson);
    }
  } catch {
    // Ignore storage access errors in headless tests
  }

  const world = structuredClone(saveV1.world);
  world.creatures = world.creatures.map(migrateCreatureV1ToV2);
  return {
    schemaVersion: 2,
    savedAtIso: saveV1.savedAtIso,
    world,
  };
}

function migrateV2ToV3(saveV2: SaveFileV2, rawJson?: string): SaveFileV3 {
  try {
    if (
      rawJson &&
      typeof localStorage !== "undefined" &&
      !localStorage.getItem(PHASE2_MIGRATION_BACKUP_KEY)
    ) {
      localStorage.setItem(PHASE2_MIGRATION_BACKUP_KEY, rawJson);
    }
  } catch {
    // Ignore storage access errors in headless tests
  }

  const world = structuredClone(saveV2.world);
  if (typeof world.socialUpdateTimer !== "number") {
    world.socialUpdateTimer = 0;
  }
  world.creatures = world.creatures.map((c) => migrateCreatureV2ToV3(c, world));

  const livingById = new Map(world.creatures.map((c) => [c.id, c]));
  for (const c of world.creatures) {
    const ageDays = c.ageSeconds / SIM_CONFIG.DAY_SECONDS;
    if (ageDays >= SIM_CONFIG.ADULT_AGE_DAYS || c.primaryCaregiverId) continue;

    let nearestParent: Creature | null = null;
    let bestDist = SIM_CONFIG.SOCIAL_PERCEPTION_RADIUS * 2;
    for (const pid of c.parentIds) {
      const p = livingById.get(pid);
      if (!p || !p.alive) continue;
      const d = Math.hypot(p.x - c.x, p.y - c.y);
      if (d <= bestDist) {
        bestDist = d;
        nearestParent = p;
      }
    }
    if (nearestParent) {
      c.primaryCaregiverId = nearestParent.id;
      c.socialBonds.push({
        targetId: nearestParent.id,
        familiarity: 0,
        attachment: SIM_CONFIG.YOUNG_OTHER_PARENT_INIT,
        sharedTimeSeconds: 0,
        lastEncounterAt: world.simTimeSeconds,
        isFamily: true,
      });
    }
  }

  return {
    schemaVersion: 3,
    savedAtIso: saveV2.savedAtIso,
    world,
  };
}

function migrateV3ToV4(saveV3: SaveFileV3, rawJson?: string): SaveFileV4 {
  try {
    if (
      rawJson &&
      typeof localStorage !== "undefined" &&
      !localStorage.getItem(PHASE3_MIGRATION_BACKUP_KEY)
    ) {
      localStorage.setItem(PHASE3_MIGRATION_BACKUP_KEY, rawJson);
    }
  } catch {
    // Ignore storage access errors in headless tests
  }

  const world = structuredClone(saveV3.world);
  if (!Array.isArray(world.hearths)) world.hearths = [];
  // Initialize ecological rhythm at a fertile peak relative to existing simulation time
  if (typeof world.rhythmEpoch !== "number") {
    world.rhythmEpoch = world.simTimeSeconds ?? 0;
  }
  if (!world.lastEcologyPhase) {
    world.lastEcologyPhase = "Fertile";
  }

  world.creatures = world.creatures.map(migrateCreatureV3ToV4);
  sanitizeWorldReferences(world);

  return {
    schemaVersion: 4,
    savedAtIso: saveV3.savedAtIso,
    world,
  };
}

function migrateV4ToV5(saveV4: SaveFileV4, rawJson?: string): SaveFileV5 {
  try {
    if (
      rawJson &&
      typeof localStorage !== "undefined" &&
      !localStorage.getItem(PHASE4_MIGRATION_BACKUP_KEY)
    ) {
      localStorage.setItem(PHASE4_MIGRATION_BACKUP_KEY, rawJson);
    }
  } catch {
    // Ignore storage access errors in headless tests
  }

  const world = structuredClone(saveV4.world);
  const season = getCurrentSeason(world);
  if (!world.lastSeason) {
    world.lastSeason = season;
  }
  if (!world.weather) {
    world.weather = createInitialWeather(season);
  }
  sanitizeWorldReferences(world);

  return {
    schemaVersion: 5,
    savedAtIso: saveV4.savedAtIso,
    world,
  };
}

/**
 * Validates and migrates a parsed JSON save payload into v5.
 * Supports sequential migration: v1 -> v2 -> v3 -> v4 -> v5.
 */
export function deserializeSave(
  rawJson: string,
): { ok: true; save: SaveFileV5; migrated?: boolean } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: "File is not valid JSON." };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: "Invalid save file structure." };
  }

  const version = parsed.schemaVersion;
  if (typeof version !== "number") {
    return { ok: false, error: "Missing save schemaVersion." };
  }

  const w = parsed.world;
  if (
    !isRecord(w) ||
    !Array.isArray(w.tiles) ||
    !Array.isArray(w.creatures) ||
    !Array.isArray(w.trees) ||
    !Array.isArray(w.foods) ||
    typeof w.cols !== "number" ||
    typeof w.rows !== "number"
  ) {
    return { ok: false, error: "Save file is missing required world data." };
  }
  if (w.tiles.length !== w.cols * w.rows) {
    return { ok: false, error: "World terrain dimensions do not match tiles." };
  }

  let resultSave: SaveFileV5;
  let migrated = false;

  if (version === 1) {
    const v2 = migrateV1ToV2(parsed as unknown as SaveFileV1, rawJson);
    const v3 = migrateV2ToV3(v2);
    const v4 = migrateV3ToV4(v3);
    resultSave = migrateV4ToV5(v4);
    migrated = true;
  } else if (version === 2) {
    const v3 = migrateV2ToV3(parsed as unknown as SaveFileV2, rawJson);
    const v4 = migrateV3ToV4(v3);
    resultSave = migrateV4ToV5(v4);
    migrated = true;
  } else if (version === 3) {
    const v4 = migrateV3ToV4(parsed as unknown as SaveFileV3, rawJson);
    resultSave = migrateV4ToV5(v4);
    migrated = true;
  } else if (version === 4) {
    const rawV4 = parsed as unknown as SaveFileV4;
    const world = structuredClone(rawV4.world);
    if (!Array.isArray(world.hearths)) world.hearths = [];
    if (typeof world.socialUpdateTimer !== "number") world.socialUpdateTimer = 0;
    if (typeof world.rhythmEpoch !== "number") world.rhythmEpoch = 0;
    if (!world.lastEcologyPhase) world.lastEcologyPhase = "Fertile";
    world.hearths = world.hearths.slice(0, SIM_CONFIG.MAX_HEARTHS) as Hearth[];
    world.creatures = world.creatures
      .map((c) => migrateCreatureV2ToV3(c, world))
      .map(migrateCreatureV3ToV4);
    sanitizeWorldReferences(world);
    resultSave = migrateV4ToV5(
      {
        schemaVersion: 4,
        savedAtIso: rawV4.savedAtIso,
        world,
      },
      rawJson,
    );
    migrated = true;
  } else if (version === 5) {
    const rawV5 = parsed as unknown as SaveFileV5;
    const world = structuredClone(rawV5.world);
    if (!Array.isArray(world.hearths)) world.hearths = [];
    if (typeof world.socialUpdateTimer !== "number") world.socialUpdateTimer = 0;
    if (typeof world.rhythmEpoch !== "number") world.rhythmEpoch = 0;
    if (!world.lastEcologyPhase) world.lastEcologyPhase = "Fertile";
    const season = getCurrentSeason(world);
    if (!world.lastSeason) world.lastSeason = season;
    if (!world.weather) world.weather = createInitialWeather(season);
    world.hearths = world.hearths.slice(0, SIM_CONFIG.MAX_HEARTHS) as Hearth[];
    world.creatures = world.creatures
      .map((c) => migrateCreatureV2ToV3(c, world))
      .map(migrateCreatureV3ToV4);
    sanitizeWorldReferences(world);
    resultSave = {
      schemaVersion: 5,
      savedAtIso: rawV5.savedAtIso,
      world,
    };
  } else {
    return {
      ok: false,
      error: `Unsupported save schema version: ${version}.`,
    };
  }

  const ownershipErr = validateResourceOwnershipUniqueness(resultSave.world);
  if (ownershipErr) {
    return { ok: false, error: ownershipErr };
  }

  return { ok: true, save: resultSave, migrated };
}

export function saveWorldToLocalStorage(world: WorldState): SaveFileV5 | null {
  try {
    const payload = serializeWorld(world);
    localStorage.setItem(PRIMARY_SAVE_KEY, JSON.stringify(payload));
    return payload;
  } catch {
    return null;
  }
}

export function backupWorldInLocalStorage(world: WorldState): void {
  try {
    const payload = serializeWorld(world);
    localStorage.setItem(BACKUP_SAVE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors on secondary backup
  }
}

export function loadWorldFromLocalStorage():
  | { ok: true; save: SaveFileV5; migrated?: boolean }
  | { ok: false; error: string } {
  try {
    const raw = localStorage.getItem(PRIMARY_SAVE_KEY);
    if (!raw) return { ok: false, error: "No local save found." };
    return deserializeSave(raw);
  } catch {
    return { ok: false, error: "Unable to access local storage." };
  }
}

export function exportWorldToFile(world: WorldState): void {
  const payload = serializeWorld(world);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const day = Math.floor(world.simTimeSeconds / SIM_CONFIG.DAY_SECONDS) + 1;
  const filename = `project-genesis-day${day}.json`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
