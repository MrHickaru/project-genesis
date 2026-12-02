import { createInitialAffect } from "./affect.ts";
import { getLifeStage, updateCreatureBehavior } from "./behavior.ts";
import { SIM_CONFIG } from "./config.ts";
import { getEcologicalPhase, getFertilityMultiplier } from "./ecology.ts";
import {
  createInitialWeather,
  getCurrentSeason,
  getWeatherFertilityMultiplier,
  updateWeather,
} from "./weather.ts";
import { updateDivineEconomy } from "./divine.ts";
import {
  getSanctuaryBonuses,
  updateSanctuaryBuilding,
} from "./sanctuary.ts";
import { updatePredators } from "./threats.ts";
import { createFounderTraits, inheritTraits } from "./genetics.ts";
import {
  dropCarriedFood,
  getTotalPhysicalFood,
  pruneExpiredClaimsAndReservations,
  releaseCreatureClaimsAndReservations,
  updateHearthAssociation,
  updateHearthsAndSpoilage,
} from "./hearth.ts";
import {
  addJournalEntry,
  observeResourceMemory,
  reinforceMemory,
} from "./memory.ts";
import { Rng, clamp, generateCreatureName } from "./prng.ts";
import {
  getSocialBond,
  initializeParentOffspringBonds,
  notifyWitnessedLoss,
  updateWorldSocialBonds,
} from "./social.ts";
import {
  findNearestLandPoint,
  generateTerrain,
  isWaterAtWorld,
  paintWaterAtWorld,
} from "./terrain.ts";
import {
  Creature,
  CreatureTraits,
  EventCategory,
  FoodItem,
  Tree,
  VisualEffectEvent,
  WorldState,
  WorldStats,
} from "./types.ts";

function nextId(world: WorldState, prefix: string): string {
  const id = `${prefix}_${world.nextEntityId}`;
  world.nextEntityId += 1;
  return id;
}

export function formatSimTime(seconds: number): string {
  const totalDays = Math.floor(seconds / SIM_CONFIG.DAY_SECONDS) + 1;
  const dayProgress = (seconds % SIM_CONFIG.DAY_SECONDS) / SIM_CONFIG.DAY_SECONDS;
  const hour = Math.floor(dayProgress * 24);
  return `Day ${totalDays} · ${String(hour).padStart(2, "0")}:00`;
}

export function addWorldEvent(
  world: WorldState,
  category: EventCategory,
  message: string,
  creatureId?: string,
): void {
  world.events.unshift({
    id: nextId(world, "evt"),
    timeSeconds: world.simTimeSeconds,
    category,
    message,
    creatureId,
  });
  if (world.events.length > SIM_CONFIG.MAX_EVENT_LOG) {
    world.events.length = SIM_CONFIG.MAX_EVENT_LOG;
  }
}

function recordLineage(world: WorldState, creature: Creature): void {
  world.lineage[creature.id] = {
    id: creature.id,
    name: creature.name,
    generation: creature.generation,
    parentIds: [...creature.parentIds],
    hue: creature.traits.hue,
    saturation: creature.traits.saturation,
    birthTimeSeconds: creature.birthTimeSeconds,
    deathTimeSeconds: creature.deathTimeSeconds,
    deathCause: creature.deathCause,
    offspringCount: creature.offspringCount,
    journal: creature.journal.map((j) => ({ ...j })),
  };
}

function makeCreature(
  world: WorldState,
  rng: Rng,
  x: number,
  y: number,
  generation: number,
  parentIds: string[],
  traits: CreatureTraits,
  initialAgeSeconds: number,
): Creature {
  const dry = findNearestLandPoint(world, x, y);
  const creature: Creature = {
    id: nextId(world, "being"),
    name: generateCreatureName(rng),
    x: dry.x,
    y: dry.y,
    vx: 0,
    vy: 0,
    facing: rng.range(0, Math.PI * 2),

    ageSeconds: initialAgeSeconds,
    health: 100,
    hunger: rng.range(12, 26),
    thirst: rng.range(10, 24),
    energy: rng.range(78, 96),

    traits,
    generation,
    parentIds,
    offspringCount: 0,

    activity: "Wandering",
    motivation: "Awakening to the world",
    targetX: null,
    targetY: null,
    targetFoodId: null,
    targetMateId: null,
    targetMemoryId: null,
    actionTimer: 0,
    reproductionCooldown:
      generation === 1 ? rng.range(12, 32) : SIM_CONFIG.REPRODUCE_COOLDOWN_SECONDS,
    wanderTimer: rng.range(0.3, 1.8),
    wanderAngle: rng.range(0, Math.PI * 2),

    affect: createInitialAffect(),
    memories: [],
    journal: [],

    socialBonds: [],
    primaryCaregiverId: null,
    socialTargetId: null,
    socialCommitTimer: 0,
    socialCooldownUntil: 0,
    parentWaitTimer: 0,
    parentWaitCooldownUntil: 0,
    recentObservations: [],

    carriedFood: null,
    hearthAssociations: [],
    provisioningTask: null,
    provisioningCooldownUntil: 0,
    observedProvisioning: false,
    berriesDeposited: 0,
    berriesConsumedFromHearths: 0,
    firstDepositLogged: false,
    firstHearthEstablishedLogged: false,

    alive: true,
    birthTimeSeconds: world.simTimeSeconds,
    deathTimeSeconds: null,
    deathCause: null,

    blessedGlowTimer: 0,
  };

  addJournalEntry(
    creature,
    world.simTimeSeconds,
    "birth",
    parentIds.length > 0
      ? `Born into the valley (Gen ${generation}).`
      : "Awakened as a first-born being.",
  );

  world.creatures.push(creature);
  if (generation > world.highestGeneration) {
    world.highestGeneration = generation;
  }
  recordLineage(world, creature);
  return creature;
}

function pickRandomLandSpot(
  world: WorldState,
  rng: Rng,
  paddingPx = 48,
): { x: number; y: number } {
  const w = world.cols * world.tileSize;
  const h = world.rows * world.tileSize;
  for (let attempt = 0; attempt < 40; attempt++) {
    const x = rng.range(paddingPx, w - paddingPx);
    const y = rng.range(paddingPx, h - paddingPx);
    if (!isWaterAtWorld(world, x, y)) {
      return { x, y };
    }
  }
  return findNearestLandPoint(world, w * 0.5, h * 0.5);
}

function createTree(world: WorldState, rng: Rng, x: number, y: number): Tree | null {
  if (world.trees.length >= SIM_CONFIG.MAX_TREES) return null;
  if (isWaterAtWorld(world, x, y)) return null;

  const tree: Tree = {
    id: nextId(world, "tree"),
    x,
    y,
    scale: rng.range(0.84, 1.18),
    hueShift: rng.range(-12, 14),
    fruitTimer: rng.range(
      SIM_CONFIG.TREE_FRUIT_INTERVAL_MIN * 0.4,
      SIM_CONFIG.TREE_FRUIT_INTERVAL_MAX,
    ),
  };
  world.trees.push(tree);
  return tree;
}

function createFood(
  world: WorldState,
  rng: Rng,
  x: number,
  y: number,
  source: "natural" | "divine",
): FoodItem | null {
  if (getTotalPhysicalFood(world) >= SIM_CONFIG.MAX_FOOD_ITEMS) return null;
  if (isWaterAtWorld(world, x, y)) return null;

  const food: FoodItem = {
    id: nextId(world, "food"),
    x,
    y,
    nutrition:
      source === "divine"
        ? SIM_CONFIG.FOOD_NUTRITION_DIVINE
        : SIM_CONFIG.FOOD_NUTRITION_NATURAL,
    source,
    hue:
      source === "divine"
        ? Math.floor(rng.range(38, 54))
        : Math.floor(rng.pick([14, 28, 330, 275])),
    ageSeconds: 0,
  };
  world.foods.push(food);
  return food;
}

/**
 * Creates a brand-new living world with terrain, trees, food, and ~5 initial beings.
 */
export function createInitialWorld(seed = Date.now() >>> 0): WorldState {
  const rng = new Rng(seed);
  const cols = SIM_CONFIG.GRID_COLS;
  const rows = SIM_CONFIG.GRID_ROWS;
  const tileSize = SIM_CONFIG.TILE_SIZE;

  const world: WorldState = {
    seed,
    rngState: rng.state,
    nextEntityId: 1,
    simTimeSeconds: 0,
    socialUpdateTimer: 0,
    rhythmEpoch: 0,
    lastEcologyPhase: "Fertile",
    lastSeason: "Spring",
    weather: createInitialWeather("Spring"),
    cols,
    rows,
    tileSize,
    tiles: generateTerrain(cols, rows, rng),
    trees: [],
    foods: [],
    hearths: [],
    creatures: [],
    lineage: {},
    events: [],
    totalBirths: 0,
    totalDeaths: 0,
    highestGeneration: 1,
    resourceClaims: [],
    depositReservations: [],
  };

  // Scatter initial trees
  for (let i = 0; i < SIM_CONFIG.INITIAL_TREES; i++) {
    const spot = pickRandomLandSpot(world, rng, 56);
    createTree(world, rng, spot.x, spot.y);
  }

  // Scatter initial food near trees and across clearings
  for (let i = 0; i < SIM_CONFIG.INITIAL_FOOD; i++) {
    if (world.trees.length > 0 && rng.next() < 0.7) {
      const tree = rng.pick(world.trees);
      const angle = rng.range(0, Math.PI * 2);
      const dist = rng.range(18, SIM_CONFIG.TREE_FRUIT_RADIUS);
      createFood(
        world,
        rng,
        tree.x + Math.cos(angle) * dist,
        tree.y + Math.sin(angle) * dist,
        "natural",
      );
    } else {
      const spot = pickRandomLandSpot(world, rng, 48);
      createFood(world, rng, spot.x, spot.y, "natural");
    }
  }

  // Spawn ~5 initial primitive beings near the heart of the valley
  const centerX = (cols * tileSize) * 0.5;
  const centerY = (rows * tileSize) * 0.48;
  for (let i = 0; i < SIM_CONFIG.INITIAL_CREATURES; i++) {
    const angle = (i / SIM_CONFIG.INITIAL_CREATURES) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const radius = rng.range(45, 165);
    const rawX = centerX + Math.cos(angle) * radius;
    const rawY = centerY + Math.sin(angle) * radius;
    const traits = createFounderTraits(rng);
    // Start initial beings as young adults so the player can soon witness bonding & Gen 2
    const startAge = SIM_CONFIG.ADULT_AGE_DAYS * SIM_CONFIG.DAY_SECONDS + rng.range(5, 40);
    makeCreature(world, rng, rawX, rawY, 1, [], traits, startAge);
  }

  addWorldEvent(
    world,
    "milestone",
    `A new world awakens with ${world.creatures.length} first-born beings.`,
  );

  world.rngState = rng.state;
  return world;
}

/**
 * Advances the entire ecosystem by one fixed simulation tick (`dt` seconds).
 * Returns transient visual-effect cues for the renderer without coupling sim to canvas.
 */
export function stepWorld(
  world: WorldState,
  dt: number,
): VisualEffectEvent[] {
  const rng = new Rng(world.rngState);
  const effects: VisualEffectEvent[] = [];

  world.simTimeSeconds += dt;
  world.socialUpdateTimer += dt;

  if (world.socialUpdateTimer >= SIM_CONFIG.SOCIAL_UPDATE_INTERVAL) {
    // Advance social perception & bonds on simulation time
    while (world.socialUpdateTimer >= SIM_CONFIG.SOCIAL_UPDATE_INTERVAL) {
      updateWorldSocialBonds(world, SIM_CONFIG.SOCIAL_UPDATE_INTERVAL);
      world.socialUpdateTimer -= SIM_CONFIG.SOCIAL_UPDATE_INTERVAL;
    }
  }

  // 1. Update ecological rhythm, hearths, claims, divine economy, sanctuary, and predators
  pruneExpiredClaimsAndReservations(world);
  updateHearthsAndSpoilage(world);
  updateDivineEconomy(world, dt);
  updateSanctuaryBuilding(world, dt, rng, effects);
  updatePredators(world, dt, rng, effects);

  const fertility =
    getFertilityMultiplier(world) *
    getWeatherFertilityMultiplier(world) *
    getSanctuaryBonuses(world).fertilityMultiplier;
  const currentEcoPhase = getEcologicalPhase(world);
  if (currentEcoPhase !== world.lastEcologyPhase) {
    world.lastEcologyPhase = currentEcoPhase;
    if (currentEcoPhase === "Lean") {
      addWorldEvent(
        world,
        "ecology",
        "The valley enters a leaner stretch; wild berries grow more slowly.",
      );
    } else if (currentEcoPhase === "Fertile") {
      addWorldEvent(
        world,
        "ecology",
        "The valley flourishes again with abundant wild berries.",
      );
    }
  }

  // Update seasons & deterministic weather
  const currentSeason = getCurrentSeason(world);
  if (world.lastSeason !== currentSeason) {
    world.lastSeason = currentSeason;
    const seasonNotes: Record<typeof currentSeason, string> = {
      Spring: "Spring arrives in the valley; mild air and fresh growth return.",
      Summer: "Summer warms the valley; days grow brighter and drier.",
      Autumn: "Autumn settles over the valley; foliage turns amber as air cools.",
      Winter: "Winter arrives; the valley grows cold and hearths become vital shelter.",
    };
    addWorldEvent(world, "ecology", seasonNotes[currentSeason]);
  }

  const weatherChanged = updateWeather(world, dt, rng);
  if (weatherChanged && world.weather) {
    if (world.weather.kind === "Rain") {
      addWorldEvent(world, "ecology", "A gentle rain moves across the valley.");
    } else if (world.weather.kind === "DrySpell") {
      addWorldEvent(world, "ecology", "A dry spell settles in; thirst rises faster.");
    } else if (world.weather.kind === "ColdSnap") {
      addWorldEvent(
        world,
        "ecology",
        "A cold snap sweeps the valley; beings seek warmth and shelter.",
      );
    }
  }

  const totalFoodNow = getTotalPhysicalFood(world);
  for (const tree of world.trees) {
    if (totalFoodNow >= SIM_CONFIG.MAX_FOOD_ITEMS) {
      // Do not accumulate unbounded production debt while global food budget is full
      tree.fruitTimer = Math.max(tree.fruitTimer, 1.5);
      continue;
    }
    tree.fruitTimer -= dt * fertility;
    if (tree.fruitTimer <= 0) {
      tree.fruitTimer = rng.range(
        SIM_CONFIG.TREE_FRUIT_INTERVAL_MIN,
        SIM_CONFIG.TREE_FRUIT_INTERVAL_MAX,
      );
      if (getTotalPhysicalFood(world) < SIM_CONFIG.MAX_FOOD_ITEMS) {
        const nearbyFood = world.foods.filter(
          (f) => Math.hypot(f.x - tree.x, f.y - tree.y) <= SIM_CONFIG.TREE_FRUIT_RADIUS + 8,
        ).length;
        if (nearbyFood < SIM_CONFIG.TREE_LOCAL_FOOD_LIMIT) {
          const angle = rng.range(0, Math.PI * 2);
          const dist = rng.range(18, SIM_CONFIG.TREE_FRUIT_RADIUS);
          createFood(
            world,
            rng,
            clamp(tree.x + Math.cos(angle) * dist, 16, world.cols * world.tileSize - 16),
            clamp(tree.y + Math.sin(angle) * dist, 16, world.rows * world.tileSize - 16),
            "natural",
          );
        }
      }
    }
  }

  // Age food items slightly (no harsh spoiling in Phase 1, just tracking)
  for (const food of world.foods) {
    food.ageSeconds += dt;
  }

  // 2. Update living creatures
  const living = world.creatures.filter((c) => c.alive);
  let livingCount = living.length;
  const newlyBorn: Creature[] = [];

  for (const creature of living) {
    if (!creature.alive) continue;

    updateCreatureBehavior(world, creature, livingCount, dt, rng, {
      onConsumeFood: (foodId, eater) => {
        const idx = world.foods.findIndex((f) => f.id === foodId);
        if (idx >= 0) {
          const item = world.foods[idx];
          world.foods.splice(idx, 1);
          eater.hunger = clamp(eater.hunger - item.nutrition, 0, 100);
          eater.health = clamp(eater.health + 4, 0, 100);
          return item;
        }
        return null;
      },
      onObservedConsumption: (demonstrator, category, x, y) => {
        const obsRadiusSq = SIM_CONFIG.OBSERVATION_RADIUS ** 2;
        const now = world.simTimeSeconds;
        for (const observer of world.creatures) {
          if (!observer.alive || observer.id === demonstrator.id) continue;
          const dSq = (observer.x - x) ** 2 + (observer.y - y) ** 2;
          if (dSq > obsRadiusSq) continue;

          // Eligibility & learning weight from age + familiarity + attachment
          const isYoung = getLifeStage(observer) === "Young";
          const bond = getSocialBond(observer, demonstrator.id);
          const famFactor = bond ? bond.familiarity / 100 : 0;
          const attachFactor = bond ? bond.attachment / 100 : 0;
          const isCaregiver = observer.primaryCaregiverId === demonstrator.id;
          const isFamily = observer.parentIds.includes(demonstrator.id);

          const baseChance = isYoung ? 0.85 : 0.42;
          const socialBonus =
            (isCaregiver ? 0.35 : isFamily ? 0.2 : 0) +
            famFactor * 0.25 +
            attachFactor * 0.25;
          const learningWeight = clamp(baseChance + socialBonus, 0.35, 1.35);

          // Adults without any familiarity still occasionally notice close foraging
          if (!isYoung && !isFamily && (!bond || bond.familiarity < 8) && rng.next() > 0.45) {
            continue;
          }

          const res = observeResourceMemory(
            observer,
            category,
            x,
            y,
            demonstrator.id,
            demonstrator.name,
            now,
            learningWeight,
          );
          if (res.created) {
            effects.push({
              kind: "learn",
              x: observer.x,
              y: observer.y,
              hue: observer.traits.hue,
            });
          }
        }
      },
      onPickupFood: (_picker, x, y) => {
        effects.push({ kind: "pickup", x, y });
      },
      onHearthDeposit: (depositor, hearth) => {
        effects.push({ kind: "deposit", x: hearth.x, y: hearth.y, hue: depositor.traits.hue });
        // Nearby observers discover the hearth & note provisioning (not verified consumption)
        const obsRadiusSq = SIM_CONFIG.OBSERVATION_RADIUS ** 2;
        for (const observer of world.creatures) {
          if (!observer.alive || observer.id === depositor.id) continue;
          if ((observer.x - hearth.x) ** 2 + (observer.y - hearth.y) ** 2 <= obsRadiusSq) {
            updateHearthAssociation(observer, hearth, world.simTimeSeconds, 12, false);
            observer.observedProvisioning = true;
          }
        }
      },
      onHearthCreated: (founder, hearth) => {
        effects.push({ kind: "hearth", x: hearth.x, y: hearth.y, hue: founder.traits.hue });
        addWorldEvent(
          world,
          "hearth",
          `${founder.name} established a new hearth: ${hearth.name}.`,
          founder.id,
        );
        const obsRadiusSq = SIM_CONFIG.OBSERVATION_RADIUS ** 2;
        for (const observer of world.creatures) {
          if (!observer.alive || observer.id === founder.id) continue;
          if ((observer.x - hearth.x) ** 2 + (observer.y - hearth.y) ** 2 <= obsRadiusSq) {
            updateHearthAssociation(observer, hearth, world.simTimeSeconds, 14, false);
            observer.observedProvisioning = true;
          }
        }
      },
      onReproduce: (parentA, parentB) => {
        if (livingCount >= SIM_CONFIG.HARD_POPULATION_CAP) return;
        const childGen = Math.max(parentA.generation, parentB.generation) + 1;
        const childTraits = inheritTraits(parentA.traits, parentB.traits, rng);
        const childX = (parentA.x + parentB.x) * 0.5 + rng.range(-10, 10);
        const childY = (parentA.y + parentB.y) * 0.5 + rng.range(-10, 10);

        const prevHighest = world.highestGeneration;
        const child = makeCreature(
          world,
          rng,
          childX,
          childY,
          childGen,
          [parentA.id, parentB.id],
          childTraits,
          0,
        );
        // Move newly created child into newlyBorn list until end of tick loop
        world.creatures.pop();
        newlyBorn.push(child);

        parentA.offspringCount += 1;
        parentB.offspringCount += 1;
        parentA.reproductionCooldown = SIM_CONFIG.REPRODUCE_COOLDOWN_SECONDS;
        parentB.reproductionCooldown = SIM_CONFIG.REPRODUCE_COOLDOWN_SECONDS;
        parentA.energy = clamp(parentA.energy - 14, 0, 100);
        parentB.energy = clamp(parentB.energy - 14, 0, 100);

        initializeParentOffspringBonds(
          child,
          parentA,
          parentB,
          world.simTimeSeconds,
        );

        addJournalEntry(
          parentA,
          world.simTimeSeconds,
          "reproduction",
          `Welcomed ${child.name} with ${parentB.name}.`,
        );
        addJournalEntry(
          parentB,
          world.simTimeSeconds,
          "reproduction",
          `Welcomed ${child.name} with ${parentA.name}.`,
        );

        recordLineage(world, parentA);
        recordLineage(world, parentB);

        world.totalBirths += 1;
        livingCount += 1;

        addWorldEvent(
          world,
          "birth",
          `${child.name} (Gen ${child.generation}) was born to ${parentA.name} & ${parentB.name}.`,
          child.id,
        );
        if (childGen > prevHighest) {
          addWorldEvent(
            world,
            "milestone",
            `Generation ${childGen} has begun with ${child.name}.`,
            child.id,
          );
        }
        effects.push({
          kind: "birth",
          x: child.x,
          y: child.y,
          hue: child.traits.hue,
        });
      },
    });

    // 3. Check mortality (old age, starvation, dehydration)
    let deathCause: string | null = null;
    if (creature.ageSeconds >= creature.traits.maxAgeSeconds) {
      deathCause = "old age";
    } else if (creature.health <= 0) {
      if (creature.thirst >= 95 && creature.thirst >= creature.hunger) {
        deathCause = "dehydration";
      } else if (creature.hunger >= 95) {
        deathCause = "starvation";
      } else {
        deathCause = "exhaustion";
      }
    }

    if (deathCause) {
      creature.alive = false;
      creature.deathTimeSeconds = world.simTimeSeconds;
      creature.deathCause = deathCause;
      creature.vx = 0;
      creature.vy = 0;
      releaseCreatureClaimsAndReservations(world, creature.id);
      dropCarriedFood(world, creature);
      creature.provisioningTask = null;
      world.totalDeaths += 1;
      livingCount -= 1;

      addJournalEntry(
        creature,
        world.simTimeSeconds,
        "death",
        `Passed away from ${deathCause}.`,
      );
      notifyWitnessedLoss(world, creature);
      recordLineage(world, creature);
      const ageDays = (creature.ageSeconds / SIM_CONFIG.DAY_SECONDS).toFixed(1);
      addWorldEvent(
        world,
        "death",
        `${creature.name} (Gen ${creature.generation}, ${ageDays}d) passed away from ${deathCause}.`,
        creature.id,
      );
      effects.push({
        kind: "death",
        x: creature.x,
        y: creature.y,
        hue: creature.traits.hue,
      });
    }
  }

  for (const child of newlyBorn) {
    world.creatures.push(child);
  }

  // Prune deceased entities from active simulation array (ancestry stays in world.lineage)
  if (world.creatures.some((c) => !c.alive)) {
    world.creatures = world.creatures.filter((c) => c.alive);
  }

  // Keep lineage map bounded for extreme long-running saves
  const lineageKeys = Object.keys(world.lineage);
  if (lineageKeys.length > SIM_CONFIG.MAX_LINEAGE_RECORDS) {
    const livingIds = new Set(world.creatures.map((c) => c.id));
    for (const key of lineageKeys) {
      if (Object.keys(world.lineage).length <= SIM_CONFIG.MAX_LINEAGE_RECORDS) break;
      if (!livingIds.has(key) && world.lineage[key].deathTimeSeconds !== null) {
        delete world.lineage[key];
      }
    }
  }

  world.rngState = rng.state;
  return effects;
}

// --- Divine Interventions ---

export function divinePlaceFood(
  world: WorldState,
  x: number,
  y: number,
): { ok: boolean; reason?: string; effect?: VisualEffectEvent } {
  if (isWaterAtWorld(world, x, y)) {
    return { ok: false, reason: "Place food on dry land." };
  }
  if (getTotalPhysicalFood(world) >= SIM_CONFIG.MAX_FOOD_ITEMS) {
    return { ok: false, reason: "Food abundance limit reached." };
  }
  const rng = new Rng(world.rngState);
  const food = createFood(world, rng, x, y, "divine");
  world.rngState = rng.state;
  if (!food) return { ok: false };
  return {
    ok: true,
    effect: { kind: "food", x: food.x, y: food.y, hue: food.hue },
  };
}

export function divinePlantTree(
  world: WorldState,
  x: number,
  y: number,
): { ok: boolean; reason?: string; effect?: VisualEffectEvent } {
  if (isWaterAtWorld(world, x, y)) {
    return { ok: false, reason: "Trees can only take root on land." };
  }
  if (world.trees.length >= SIM_CONFIG.MAX_TREES) {
    return { ok: false, reason: "The forest is already dense." };
  }
  const tooClose = world.trees.some((t) => Math.hypot(t.x - x, t.y - y) < 24);
  if (tooClose) {
    return { ok: false, reason: "Too close to another tree." };
  }
  const rng = new Rng(world.rngState);
  const tree = createTree(world, rng, x, y);
  world.rngState = rng.state;
  if (!tree) return { ok: false };
  return {
    ok: true,
    effect: { kind: "tree", x: tree.x, y: tree.y },
  };
}

export function divineCreateWater(
  world: WorldState,
  x: number,
  y: number,
): { ok: boolean; effect?: VisualEffectEvent } {
  const changed = paintWaterAtWorld(world, x, y, 1.15);
  return {
    ok: changed,
    effect: changed ? { kind: "water", x, y } : undefined,
  };
}

export function divineSpawnCreature(
  world: WorldState,
  x: number,
  y: number,
): { ok: boolean; reason?: string; creature?: Creature; effect?: VisualEffectEvent } {
  if (isWaterAtWorld(world, x, y)) {
    return { ok: false, reason: "Spawn beings on land." };
  }
  if (world.creatures.length >= SIM_CONFIG.HARD_POPULATION_CAP) {
    return { ok: false, reason: "World carrying capacity reached." };
  }
  const rng = new Rng(world.rngState);
  const traits = createFounderTraits(rng);
  const startAge = SIM_CONFIG.ADULT_AGE_DAYS * SIM_CONFIG.DAY_SECONDS * 0.5;
  const creature = makeCreature(world, rng, x, y, 1, [], traits, startAge);
  world.rngState = rng.state;

  addWorldEvent(
    world,
    "divine",
    `A new being, ${creature.name}, was brought into the world.`,
    creature.id,
  );
  return {
    ok: true,
    creature,
    effect: { kind: "spawn", x: creature.x, y: creature.y, hue: traits.hue },
  };
}

export function divineHealCreature(
  world: WorldState,
  x: number,
  y: number,
  pickRadius = 26,
): { ok: boolean; creature?: Creature; effect?: VisualEffectEvent } {
  const target = findCreatureNear(world, x, y, pickRadius);
  if (!target) return { ok: false };

  target.health = 100;
  target.hunger = Math.max(0, target.hunger - 20);
  target.thirst = Math.max(0, target.thirst - 20);
  target.energy = Math.min(100, target.energy + 25);
  target.affect.comfort = clamp(target.affect.comfort + 18, 0, 100);
  target.affect.stress = clamp(target.affect.stress - 24, 0, 100);
  target.blessedGlowTimer = 2.5;

  reinforceMemory(
    target,
    "restorative",
    target.x,
    target.y,
    world.simTimeSeconds,
    0.35,
  );
  addJournalEntry(
    target,
    world.simTimeSeconds,
    "care",
    "Felt sudden warmth and relief.",
  );

  addWorldEvent(
    world,
    "divine",
    `${target.name} was gently healed.`,
    target.id,
  );

  return {
    ok: true,
    creature: target,
    effect: { kind: "heal", x: target.x, y: target.y, hue: 46 },
  };
}

export function findCreatureNear(
  world: WorldState,
  x: number,
  y: number,
  maxRadius = 22,
): Creature | null {
  let best: Creature | null = null;
  let bestDistSq = maxRadius * maxRadius;
  for (const creature of world.creatures) {
    if (!creature.alive) continue;
    const dSq = (creature.x - x) ** 2 + (creature.y - y) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = creature;
    }
  }
  return best;
}

export function renameCreature(
  world: WorldState,
  creatureId: string,
  rawName: string,
): { ok: boolean; name?: string } {
  const cleaned = rawName.trim().replace(/\s+/g, " ").slice(0, 18);
  if (!cleaned) return { ok: false };

  const living = world.creatures.find((c) => c.id === creatureId);
  if (living) {
    living.name = cleaned;
  }
  if (world.lineage[creatureId]) {
    world.lineage[creatureId].name = cleaned;
  }
  if (!living && !world.lineage[creatureId]) {
    return { ok: false };
  }
  return { ok: true, name: cleaned };
}

export function getWorldStats(world: WorldState): WorldStats {
  return {
    livingCount: world.creatures.length,
    totalBirths: world.totalBirths,
    totalDeaths: world.totalDeaths,
    highestGeneration: world.highestGeneration,
    simTimeSeconds: world.simTimeSeconds,
  };
}
