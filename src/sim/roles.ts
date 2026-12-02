import { getLifeStage } from "./behavior.ts";
import { SIM_CONFIG } from "./config.ts";
import { getEcologicalPhase } from "./ecology.ts";
import { getHearthStatus, getPreferredHearthId } from "./hearth.ts";
import { clamp } from "./prng.ts";
import { getCurrentSeason } from "./weather.ts";
import {
  BandInfo,
  Creature,
  EmergentRole,
  Hearth,
  RoleAssessment,
  WorldState,
} from "./types.ts";

/**
 * Computes a creature's emergent inclination purely from genetics + lived experience.
 * No hardcoded job classes: inclinations evolve naturally over a creature's lifetime.
 */
export function getEmergentRole(
  world: WorldState,
  creature: Creature,
): RoleAssessment {
  const stage = getLifeStage(creature);

  // 1. Elder Keeper: Elders with rich spatial memory act as living memory of the valley
  if (stage === "Elder" && creature.memories.length >= 4) {
    return {
      role: "Elder Keeper",
      reason: `Holds ${creature.memories.length} valley memories`,
      strength: clamp(creature.memories.length / 8, 0.5, 1),
    };
  }

  // Compute total deposits across all hearths
  let totalDeposited = 0;
  for (const h of world.hearths) {
    const contrib = h.contributors.find((c) => c.creatureId === creature.id);
    if (contrib) totalDeposited += contrib.depositedCount;
  }

  // Personal discoveries count
  const personalMemories = creature.memories.filter(
    (m) => m.origin === "personal",
  ).length;

  // Family & social attachment score
  let strongBonds = 0;
  let maxAttachment = 0;
  for (const b of creature.socialBonds) {
    if (b.attachment >= 45 || b.familiarity >= 55) strongBonds += 1;
    if (b.attachment > maxAttachment) maxAttachment = b.attachment;
  }

  const providerScore =
    totalDeposited * 0.35 +
    (creature.hearthAssociations.length > 0 ? 0.25 : 0) +
    (creature.carriedFood ? 0.35 : 0) +
    (1 - creature.traits.curiosity) * 0.2;

  const explorerScore =
    creature.traits.curiosity * 0.65 +
    (creature.traits.speedGene - 0.8) * 0.8 +
    personalMemories * 0.22;

  const caretakerScore =
    creature.offspringCount * 0.45 +
    strongBonds * 0.25 +
    (maxAttachment / 100) * 0.45;

  const best: Array<{ role: EmergentRole; score: number; reason: string }> = [
    {
      role: "Provider",
      score: providerScore,
      reason:
        totalDeposited > 0
          ? `Stocked ${totalDeposited} ${totalDeposited === 1 ? "berry" : "berries"} at hearths`
          : "Drawn to gathering & provisioning",
    },
    {
      role: "Explorer",
      score: explorerScore,
      reason:
        personalMemories > 0
          ? `Discovered ${personalMemories} ${personalMemories === 1 ? "place" : "places"} personally`
          : "High curiosity & swift stride",
    },
    {
      role: "Caretaker",
      score: caretakerScore,
      reason:
        creature.offspringCount > 0
          ? `Nurtured ${creature.offspringCount} offspring`
          : "Deeply bonded with companions",
    },
  ];

  best.sort((a, b) => b.score - a.score);
  const top = best[0];

  if (top.score >= 0.85) {
    return {
      role: top.role,
      reason: top.reason,
      strength: clamp((top.score - 0.5) / 1.5, 0.35, 1),
    };
  }

  return {
    role: "Wanderer",
    reason: stage === "Young" ? "Learning the valley" : "Balanced instincts",
    strength: 0.3,
  };
}

/**
 * Returns living creatures affiliated with a given hearth (familiarity >= 15 or preferred hearth).
 */
export function getHearthMemberIds(
  world: WorldState,
  hearthId: string,
): string[] {
  const members: string[] = [];
  for (const c of world.creatures) {
    if (!c.alive) continue;
    const pref = getPreferredHearthId(c);
    if (pref === hearthId) {
      members.push(c.id);
      continue;
    }
    const assoc = c.hearthAssociations.find((a) => a.hearthId === hearthId);
    if (assoc && assoc.familiarity >= 15) {
      members.push(c.id);
    }
  }
  return members;
}

/**
 * Dynamic hearth reserve target based on local household size + seasonal/ecological outlook.
 * Replaces the fixed TARGET_HEARTH_RESERVE heuristic.
 */
export function getDynamicHearthReserveTarget(
  world: WorldState,
  hearth: Hearth,
): number {
  const memberCount = getHearthMemberIds(world, hearth.id).length;
  let target = 3 + memberCount * 2;

  const season = getCurrentSeason(world);
  const ecoPhase = getEcologicalPhase(world);
  if (
    season === "Autumn" ||
    season === "Winter" ||
    ecoPhase === "Declining" ||
    ecoPhase === "Lean"
  ) {
    target += 2;
  }

  return clamp(target, 4, SIM_CONFIG.HEARTH_CAPACITY);
}

/**
 * Derives an emergent Hearth Band / Tribe for an active hearth with >= 2 living members.
 */
export function getBandForHearth(
  world: WorldState,
  hearth: Hearth,
): BandInfo | null {
  if (getHearthStatus(world, hearth) === "Abandoned") return null;
  const memberIds = getHearthMemberIds(world, hearth.id);
  if (memberIds.length < 2) return null;

  // Derive band hue from founder (if found) or average member hue
  const founder = world.creatures.find((c) => c.id === hearth.createdById);
  let hue = founder ? founder.traits.hue : 140;
  if (!founder && memberIds.length > 0) {
    let sum = 0;
    let count = 0;
    for (const id of memberIds) {
      const m = world.creatures.find((c) => c.id === id);
      if (m) {
        sum += m.traits.hue;
        count += 1;
      }
    }
    if (count > 0) hue = sum / count;
  }

  return {
    hearthId: hearth.id,
    name: `Kin of ${hearth.name}`,
    hue: Math.round(hue) % 360,
    memberIds,
  };
}

/**
 * Returns the emergent Band a creature belongs to (via their preferred hearth), if any.
 */
export function getCreatureBand(
  world: WorldState,
  creature: Creature,
): BandInfo | null {
  const prefId = getPreferredHearthId(creature);
  if (!prefId) return null;
  const hearth = world.hearths.find((h) => h.id === prefId);
  if (!hearth) return null;
  return getBandForHearth(world, hearth);
}

export interface LineageNode {
  id: string;
  name: string;
  generation: number;
  alive: boolean;
  hue: number;
  saturation: number;
  role?: EmergentRole;
}

export interface LineageData {
  creature: LineageNode;
  grandparents: LineageNode[];
  parents: LineageNode[];
  siblings: LineageNode[];
  children: LineageNode[];
  grandchildren: LineageNode[];
}

/**
 * Builds a 4-tier family lineage snapshot using both living creatures and world.lineage records.
 */
export function getLineageData(
  world: WorldState,
  creatureId: string,
): LineageData | null {
  const livingById = new Map<string, Creature>();
  for (const c of world.creatures) {
    if (c.alive) livingById.set(c.id, c);
  }

  const allIds = new Set<string>([
    ...Object.keys(world.lineage),
    ...livingById.keys(),
  ]);
  if (!allIds.has(creatureId)) return null;

  const getParentIds = (id: string): string[] => {
    const live = livingById.get(id);
    if (live) return live.parentIds;
    return world.lineage[id]?.parentIds ?? [];
  };

  const toNode = (id: string): LineageNode | null => {
    const live = livingById.get(id);
    if (live) {
      return {
        id: live.id,
        name: live.name,
        generation: live.generation,
        alive: true,
        hue: live.traits.hue,
        saturation: live.traits.saturation,
        role: getEmergentRole(world, live).role,
      };
    }
    const rec = world.lineage[id];
    if (!rec) return null;
    return {
      id: rec.id,
      name: rec.name,
      generation: rec.generation,
      alive: false,
      hue: rec.hue,
      saturation: 50,
    };
  };

  const creature = toNode(creatureId);
  if (!creature) return null;

  const parentIds = getParentIds(creatureId);
  const parents = parentIds
    .map((id) => toNode(id))
    .filter((n): n is LineageNode => Boolean(n));

  const grandparentIds = new Set<string>();
  for (const pid of parentIds) {
    for (const gpId of getParentIds(pid)) {
      grandparentIds.add(gpId);
    }
  }
  const grandparents = Array.from(grandparentIds)
    .map((id) => toNode(id))
    .filter((n): n is LineageNode => Boolean(n));

  const parentSet = new Set(parentIds);
  const siblings: LineageNode[] = [];
  if (parentSet.size > 0) {
    for (const id of allIds) {
      if (id === creatureId) continue;
      if (getParentIds(id).some((pid) => parentSet.has(pid))) {
        const node = toNode(id);
        if (node) siblings.push(node);
      }
    }
  }

  const children: LineageNode[] = [];
  const childIdSet = new Set<string>();
  for (const id of allIds) {
    if (getParentIds(id).includes(creatureId)) {
      const node = toNode(id);
      if (node) {
        children.push(node);
        childIdSet.add(id);
      }
    }
  }

  const grandchildren: LineageNode[] = [];
  if (childIdSet.size > 0) {
    for (const id of allIds) {
      if (getParentIds(id).some((pid) => childIdSet.has(pid))) {
        const node = toNode(id);
        if (node) grandchildren.push(node);
      }
    }
  }

  return {
    creature,
    grandparents,
    parents,
    siblings,
    children,
    grandchildren,
  };
}
