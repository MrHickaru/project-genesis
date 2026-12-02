import { deserializeSave, serializeWorld } from "../src/save/storage.ts";
import { getAffectState } from "../src/sim/affect.ts";
import { getWorkMetabolicMultipliers } from "../src/sim/behavior.ts";
import { SimulationClock } from "../src/sim/clock.ts";
import { SIM_CONFIG } from "../src/sim/config.ts";
import { getEcologicalPhase, getFertilityMultiplier } from "../src/sim/ecology.ts";
import { getCreatureShelterStatus, getCurrentSeason, devSetSeason } from "../src/sim/weather.ts";
import {
  getBandForHearth,
  getCreatureBand,
  getDynamicHearthReserveTarget,
  getEmergentRole,
  getLineageData,
} from "../src/sim/roles.ts";
import { getDevotion, getWorldEra, spendDivinePower } from "../src/sim/divine.ts";
import { divineSmite, divineSummonRain, spawnStalker } from "../src/sim/threats.ts";
import {
  contributeToSanctuary,
  ensureSanctuary,
  getSanctuaryBonuses,
} from "../src/sim/sanctuary.ts";
import { inheritTraits } from "../src/sim/genetics.ts";
import {
  claimFoodResource,
  consumeHearthFood,
  createHearthWithCarriedFood,
  depositCarriedFoodToHearth,
  dropCarriedFood,
  getAvailableHearthSlots,
  getHearthStatus,
  getTotalPhysicalFood,
  isFoodClaimedByOther,
  pickupGroundFood,
  reserveHearthDeposit,
  updateHearthsAndSpoilage,
} from "../src/sim/hearth.ts";
import {
  decayCreatureMemories,
  markMemoryDepleted,
  reinforceMemory,
  selectBestMemory,
} from "../src/sim/memory.ts";
import { Rng } from "../src/sim/prng.ts";
import {
  getSocialBond,
  initializeParentOffspringBonds,
  updateWorldSocialBonds,
  upsertSocialBond,
} from "../src/sim/social.ts";
import { findNearestLandPoint, isWaterAtWorld } from "../src/sim/terrain.ts";
import {
  createInitialWorld,
  divineCreateWater,
  divineHealCreature,
  divinePlaceFood,
  divinePlantTree,
  divineSpawnCreature,
  renameCreature,
  stepWorld,
} from "../src/sim/world.ts";

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

Deno.test("createInitialWorld spawns ~5 autonomous beings with natural resources", () => {
  const world = createInitialWorld(42);
  assert(world.creatures.length === SIM_CONFIG.INITIAL_CREATURES, "expected 5 initial creatures");
  assert(world.trees.length === SIM_CONFIG.INITIAL_TREES, "expected initial trees");
  assert(world.foods.length === SIM_CONFIG.INITIAL_FOOD, "expected initial food");
  assert(world.tiles.includes("water"), "expected water tiles");

  for (const c of world.creatures) {
    assert(!isWaterAtWorld(world, c.x, c.y), `creature ${c.name} spawned on water`);
    assert(c.generation === 1, "initial creatures should be gen 1");
    assert(world.lineage[c.id] !== undefined, "lineage record should exist");
  }
});

Deno.test("autonomous ecosystem sustains life and reaches Gen 2 without divine intervention", () => {
  const world = createInitialWorld(1337);
  const ticks = Math.floor(600 / SIM_CONFIG.FIXED_DT); // 10 minutes / 10 days of sim time

  for (let i = 0; i < ticks; i++) {
    stepWorld(world, SIM_CONFIG.FIXED_DT);
  }

  assert(world.totalBirths >= 1, `expected births >= 1, got ${world.totalBirths}`);
  assert(world.highestGeneration >= 2, `expected Gen >= 2, got ${world.highestGeneration}`);
  assert(world.creatures.length >= 2, `expected living creatures >= 2, got ${world.creatures.length}`);
  assert(
    world.creatures.length <= SIM_CONFIG.HARD_POPULATION_CAP,
    "population must respect hard cap",
  );
});

Deno.test("heredity blends parent traits with bounded variation", () => {
  const rng = new Rng(99);
  const pA = {
    speedGene: 0.9,
    sizeGene: 0.9,
    curiosity: 0.2,
    maxAgeSeconds: 700,
    hue: 350,
    saturation: 50,
  };
  const pB = {
    speedGene: 1.1,
    sizeGene: 1.1,
    curiosity: 0.8,
    maxAgeSeconds: 900,
    hue: 10,
    saturation: 70,
  };

  const child = inheritTraits(pA, pB, rng);
  assert(child.speedGene >= 0.72 && child.speedGene <= 1.35, "speedGene within bounds");
  assert(child.sizeGene >= 0.75 && child.sizeGene <= 1.3, "sizeGene within bounds");
  // Wrapping hue between 350 and 10 should stay near red (320..40)
  assert(child.hue >= 310 || child.hue <= 50, `expected wrapped hue near 0, got ${child.hue}`);
});

Deno.test("fixed-timestep clock runs identical ticks at 1x and 4x speeds", () => {
  const w1 = createInitialWorld(2026);
  const w4 = createInitialWorld(2026);
  const c1 = new SimulationClock();
  const c4 = new SimulationClock();
  c1.setSpeed(1);
  c4.setSpeed(4);

  // 20 seconds of simulated time: 400 frames of 0.05s at 1x vs 100 frames of 0.05s at 4x
  for (let i = 0; i < 400; i++) {
    c1.advance(0.05, (dt) => stepWorld(w1, dt));
  }
  for (let i = 0; i < 100; i++) {
    c4.advance(0.05, (dt) => stepWorld(w4, dt));
  }

  assert(
    Math.abs(w1.simTimeSeconds - w4.simTimeSeconds) < 1e-6,
    "simTimeSeconds should match across speeds",
  );
  assert(
    w1.creatures[0].x === w4.creatures[0].x && w1.creatures[0].y === w4.creatures[0].y,
    "creature position should be identical across speeds",
  );
});

Deno.test("divine tools affect world safely and heal creatures", () => {
  const world = createInitialWorld(77);
  const land = findNearestLandPoint(world, 300, 300);

  const foodRes = divinePlaceFood(world, land.x, land.y);
  assert(foodRes.ok, "food placement on land succeeds");

  // Find a land spot at least 30px away from all existing trees
  let treeSpot = land;
  for (let x = 80; x < world.cols * world.tileSize - 80; x += 24) {
    if (
      !isWaterAtWorld(world, x, land.y) &&
      world.trees.every((t) => Math.hypot(t.x - x, t.y - land.y) >= 30)
    ) {
      treeSpot = { x, y: land.y };
      break;
    }
  }
  const treeRes = divinePlantTree(world, treeSpot.x, treeSpot.y);
  assert(treeRes.ok, "tree planting on land succeeds");

  const spawnRes = divineSpawnCreature(world, land.x, land.y);
  assert(spawnRes.ok && Boolean(spawnRes.creature), "spawning creature succeeds");

  if (spawnRes.creature) {
    spawnRes.creature.health = 35;
    spawnRes.creature.hunger = 60;
    const healRes = divineHealCreature(world, spawnRes.creature.x, spawnRes.creature.y);
    assert(healRes.ok, "healing creature succeeds");
    assert(spawnRes.creature.health === 100, "healed creature health should be 100");
    assert(spawnRes.creature.hunger === 40, "healed creature hunger eased");
  }

  const waterRes = divineCreateWater(world, land.x, land.y);
  assert(waterRes.ok, "creating water succeeds");
  assert(isWaterAtWorld(world, land.x, land.y), "tile should now be water");
});

Deno.test("save serialization, renaming, v3 roundtrip, and sequential v1/v2 migration", () => {
  const world = createInitialWorld(555);
  const c = world.creatures[0];
  const partner = world.creatures[1];
  reinforceMemory(c, "food", c.x + 120, c.y, world.simTimeSeconds, 0.3);
  c.affect.comfort = 81;
  c.affect.stress = 19;
  const bond = upsertSocialBond(c, partner.id, world.simTimeSeconds, false);
  bond.familiarity = 52;
  bond.attachment = 41;
  const renameRes = renameCreature(world, c.id, "  Elder   Luma  ");
  assert(renameRes.ok && renameRes.name === "Elder Luma", "renaming trims and validates");
  stepWorld(world, SIM_CONFIG.FIXED_DT);

  const serialized = JSON.stringify(serializeWorld(world));
  const restored = deserializeSave(serialized);
  assert(restored.ok, "valid v4 save should deserialize");
  if (restored.ok) {
    assert(restored.save.schemaVersion === 5, "schemaVersion 5 preserved");
    assert(restored.save.world.creatures[0].name === "Elder Luma", "renamed name preserved");
    assert(
      restored.save.world.creatures[0].memories.length === c.memories.length,
      "memories preserved across save/load",
    );
    assert(
      restored.save.world.creatures[0].socialBonds.length >= 1,
      "social bonds preserved across save/load",
    );
    assert(
      Math.abs(restored.save.world.creatures[0].affect.comfort - c.affect.comfort) < 1e-6,
      "affect preserved across save/load",
    );
  }

  // Verify v3 -> v4 migration
  const v3Obj = JSON.parse(serialized);
  v3Obj.schemaVersion = 3;
  delete v3Obj.world.hearths;
  delete v3Obj.world.rhythmEpoch;
  for (const vc of v3Obj.world.creatures) {
    delete vc.carriedFood;
    delete vc.hearthAssociations;
    delete vc.provisioningTask;
  }
  const migratedV3 = deserializeSave(JSON.stringify(v3Obj));
  assert(migratedV3.ok && Boolean(migratedV3.migrated), "v3 save should migrate to v4");
  if (migratedV3.ok) {
    assert(Array.isArray(migratedV3.save.world.hearths), "v3 world gets hearths array");
    assert(
      migratedV3.save.world.rhythmEpoch === migratedV3.save.world.simTimeSeconds,
      "v3 world starts rhythm at fertile peak relative to current sim time",
    );
  }

  // Verify v2 -> v3 -> v4 migration preserves memories as legacy without fabricating demonstrator
  const v2Obj = JSON.parse(serialized);
  v2Obj.schemaVersion = 2;
  for (const vc of v2Obj.world.creatures) {
    delete vc.socialBonds;
    delete vc.primaryCaregiverId;
    delete vc.socialTargetId;
    delete vc.recentObservations;
    for (const m of vc.memories) {
      delete m.origin;
      delete m.learnedFromId;
      delete m.personallyVerified;
    }
  }
  const migratedV2 = deserializeSave(JSON.stringify(v2Obj));
  assert(migratedV2.ok && Boolean(migratedV2.migrated), "v2 save should migrate to v3");
  if (migratedV2.ok) {
    const mc = migratedV2.save.world.creatures[0];
    assert(mc.memories[0].origin === "legacy", "v2 memories marked legacy");
    assert(mc.memories[0].learnedFromId === undefined, "no fabricated demonstrator on legacy memory");
    assert(Array.isArray(mc.socialBonds), "v2 creature receives initialized socialBonds");
  }

  // Verify v1 -> v2 -> v3 sequential migration
  const v1Obj = JSON.parse(serialized);
  v1Obj.schemaVersion = 1;
  for (const lc of v1Obj.world.creatures) {
    delete lc.affect;
    delete lc.memories;
    delete lc.journal;
    delete lc.motivation;
    delete lc.targetMemoryId;
    delete lc.socialBonds;
    delete lc.primaryCaregiverId;
  }
  const migratedV1 = deserializeSave(JSON.stringify(v1Obj));
  assert(migratedV1.ok && Boolean(migratedV1.migrated), "v1 save should migrate sequentially to v3");
  if (migratedV1.ok) {
    const mc = migratedV1.save.world.creatures[0];
    assert(Array.isArray(mc.memories) && Array.isArray(mc.socialBonds), "v1 creature upgraded to v3");
    assert(typeof mc.affect.comfort === "number", "v1 creature gets default affect");
    assert(mc.journal.length >= 1, "v1 creature gets baseline journal");
  }

  const invalid = deserializeSave('{"schemaVersion": 999, "world": {}}');
  assert(!invalid.ok, "unsupported schemaVersion should fail cleanly");
});

Deno.test("creature learns food location individually and hungry creature returns beyond immediate sight", () => {
  const world = createInitialWorld(808);
  world.foods = [];
  world.trees = [];

  const learner = world.creatures[0];
  const stranger = world.creatures[1];
  const spot = findNearestLandPoint(world, learner.x + 260, learner.y);

  // Learner repeatedly consumes food at spot; stranger never visits it
  for (let i = 0; i < 3; i++) {
    reinforceMemory(learner, "food", spot.x + i * 4, spot.y, i * 10, 0.28);
  }

  assert(learner.memories.length === 1, "nearby food experiences should merge into 1 memory");
  assert(learner.memories[0].experiences === 3, "experiences count should be 3");
  assert(stranger.memories.length === 0, "stranger should not acquire learner's memory");
  assert(
    learner.journal.some((j) => j.kind === "habit"),
    "strong association should be logged in learner's journal",
  );

  // Place food at the remembered spot (beyond FOOD_SENSE_RADIUS) and make learner hungry
  divinePlaceFood(world, spot.x, spot.y);
  learner.hunger = 82;
  learner.thirst = 10;
  learner.energy = 95;

  const startDist = Math.hypot(spot.x - learner.x, spot.y - learner.y);
  let lockedMemory = false;
  for (let i = 0; i < 240; i++) {
    stepWorld(world, SIM_CONFIG.FIXED_DT);
    if (learner.targetMemoryId === learner.memories[0].id) {
      lockedMemory = true;
    }
  }
  const endDist = Math.hypot(spot.x - learner.x, spot.y - learner.y);
  assert(lockedMemory, "hungry creature should target its remembered food spot");
  assert(
    endDist < startDist - 40 || world.foods.length === 0,
    `expected hungry learner to move toward or eat at remembered spot (${startDist.toFixed(1)} -> ${endDist.toFixed(1)})`,
  );
});

Deno.test("depleted remembered locations lose reliability and are abandoned", () => {
  const world = createInitialWorld(909);
  world.foods = [];
  world.trees = [];

  const c = world.creatures[0];
  const spot = findNearestLandPoint(world, c.x + 220, c.y);
  const mem = reinforceMemory(c, "food", spot.x, spot.y, 0, 0.3);
  const initialRel = mem.reliability;

  markMemoryDepleted(c, mem.id, 10);
  assert(mem.reliability < initialRel, "reliability should drop when spot is empty");
  assert(selectBestMemory(c, "food", 12) === null, "depleted memory should be on cooldown");

  // Repeated empty visits push reliability below usable threshold
  markMemoryDepleted(c, mem.id, 80);
  markMemoryDepleted(c, mem.id, 160);
  assert(
    selectBestMemory(c, "food", 400) === null,
    "chronically unreliable memory should be abandoned even after cooldown",
  );

  // Unreinforced weak memory eventually decays and is forgotten
  decayCreatureMemories(c, 5000);
  assert(c.memories.length === 0, "very old unreinforced memories should be forgotten");
});

Deno.test("affect responds gradually to distress and healing without locking survival", () => {
  const world = createInitialWorld(303);
  const c = world.creatures[0];
  c.hunger = 92;
  c.thirst = 88;
  c.energy = 15;

  for (let i = 0; i < 200; i++) {
    stepWorld(world, SIM_CONFIG.FIXED_DT);
  }
  assert(
    getAffectState(c.affect) === "Distressed" || getAffectState(c.affect) === "Uneasy",
    `expected elevated distress under deprivation, got ${getAffectState(c.affect)}`,
  );

  // Divine care eases needs and restores comfort over subsequent ticks
  divineHealCreature(world, c.x, c.y);
  c.hunger = 10;
  c.thirst = 10;
  for (let i = 0; i < 200; i++) {
    stepWorld(world, SIM_CONFIG.FIXED_DT);
  }
  const recovered = getAffectState(c.affect);
  assert(
    recovered === "Calm" || recovered === "Content",
    `expected recovery to Calm/Content, got ${recovered}`,
  );
});

Deno.test("familiarity forms locally, remains bounded, and protects family bonds from eviction", () => {
  const world = createInitialWorld(412);
  const a = world.creatures[0];
  const b = world.creatures[1];
  const distant = world.creatures[2];

  const spot = findNearestLandPoint(world, 360, 360);
  a.x = spot.x;
  a.y = spot.y;
  b.x = spot.x + 24;
  b.y = spot.y;
  distant.x = spot.x + 420;
  distant.y = spot.y;

  // Protect a family bond on `a` and fill remaining slots with weak acquaintances
  const fam = upsertSocialBond(a, b.id, 0, true);
  fam.familiarity = 20;
  fam.attachment = 60;
  for (let i = 0; i < SIM_CONFIG.MAX_SOCIAL_BONDS + 4; i++) {
    const weak = upsertSocialBond(a, `acquaintance_${i}`, 0, false);
    weak.familiarity = 4 + (i % 3);
    weak.attachment = 2;
  }
  assert(a.socialBonds.length === SIM_CONFIG.MAX_SOCIAL_BONDS, "bonds must stay bounded");
  assert(getSocialBond(a, b.id) !== undefined, "family bond protected from eviction");

  for (let i = 0; i < 40; i++) {
    updateWorldSocialBonds(world, SIM_CONFIG.SOCIAL_UPDATE_INTERVAL);
    world.simTimeSeconds += SIM_CONFIG.SOCIAL_UPDATE_INTERVAL;
  }

  const bondAB = getSocialBond(a, b.id)!;
  assert(bondAB.familiarity > 20, "local encounters should increase familiarity");
  assert(getSocialBond(a, distant.id) === undefined, "distant creatures should not gain familiarity");
});

Deno.test("caregiver attachment guides young proximity while urgent needs override and orphans survive", () => {
  const world = createInitialWorld(614);
  const parentA = world.creatures[0];
  const parentB = world.creatures[1];

  const land = findNearestLandPoint(world, 420, 420);
  parentA.x = land.x;
  parentA.y = land.y;
  parentB.x = land.x + 42;
  parentB.y = land.y;

  const child = divineSpawnCreature(world, land.x + 8, land.y + 4).creature!;
  child.ageSeconds = 5; // Young
  child.parentIds = [parentA.id, parentB.id];
  initializeParentOffspringBonds(child, parentA, parentB, world.simTimeSeconds);

  assert(child.primaryCaregiverId === parentA.id, "nearest parent selected as primary caregiver");
  assert(child.memories.length === 0, "memories must not be copied at birth");

  // Place caregiver slightly beyond separation threshold while child is nourished
  parentA.x = child.x + 135;
  parentA.y = child.y;
  if (isWaterAtWorld(world, parentA.x, parentA.y)) {
    const dry = findNearestLandPoint(world, parentA.x, parentA.y);
    parentA.x = dry.x;
    parentA.y = dry.y;
  }
  child.hunger = 10;
  child.thirst = 10;
  child.energy = 90;

  const initGap = Math.hypot(parentA.x - child.x, parentA.y - child.y);
  for (let i = 0; i < 40; i++) {
    stepWorld(world, SIM_CONFIG.FIXED_DT);
  }
  const afterGap = Math.hypot(parentA.x - child.x, parentA.y - child.y);
  assert(afterGap < initGap, "young creature should move closer to caregiver when safe");

  // Urgent hunger overrides caregiver proximity
  const nearFood = findNearestLandPoint(world, child.x - 70, child.y);
  divinePlaceFood(world, nearFood.x, nearFood.y);
  child.hunger = 85;
  for (let i = 0; i < 30; i++) {
    stepWorld(world, SIM_CONFIG.FIXED_DT);
  }
  assert(
    child.activity === "Seeking food" || child.activity === "Eating",
    `urgent hunger must override caregiver proximity, got ${child.activity}`,
  );

  // Removing caregiver cleans up references safely
  parentA.alive = false;
  updateWorldSocialBonds(world, SIM_CONFIG.SOCIAL_UPDATE_INTERVAL);
  assert(child.primaryCaregiverId === null, "dead caregiver cleared safely");
});

Deno.test("experiential social learning transfers knowledge locally, requires personal verification, and resists empty cascades", () => {
  const world = createInitialWorld(718);
  world.foods = [];
  world.trees = [];

  const demonstrator = world.creatures[0];
  const youngObserver = world.creatures[1];
  const distantObserver = world.creatures[2];

  const spot = findNearestLandPoint(world, 520, 420);
  demonstrator.x = spot.x - 8;
  demonstrator.y = spot.y;
  youngObserver.x = spot.x + 28;
  youngObserver.y = spot.y;
  youngObserver.ageSeconds = 10; // Young
  youngObserver.parentIds = [demonstrator.id];
  distantObserver.x = spot.x + 320;
  distantObserver.y = spot.y;

  // Give demonstrator a personal food memory & place actual berries
  reinforceMemory(demonstrator, "food", spot.x, spot.y, world.simTimeSeconds, 0.35);
  divinePlaceFood(world, spot.x, spot.y);
  demonstrator.hunger = 85;
  demonstrator.thirst = 10;
  youngObserver.hunger = 10;
  youngObserver.thirst = 10;

  assert(youngObserver.memories.length === 0, "observer starts with zero memories");

  for (let i = 0; i < 40; i++) {
    stepWorld(world, SIM_CONFIG.FIXED_DT);
  }

  assert(
    youngObserver.memories.length === 1,
    `young observer should learn 1 food memory, got ${youngObserver.memories.length}`,
  );
  const learned = youngObserver.memories[0];
  assert(learned.origin === "observed", "learned memory origin must be observed");
  assert(learned.learnedFromId === demonstrator.id, "provenance must identify demonstrator");
  assert(!learned.personallyVerified, "observed memory starts unverified");
  assert(
    learned.reliability <= SIM_CONFIG.OBSERVED_UNVERIFIED_RELIABILITY_CAP,
    "unverified reliability starts lower than personal certainty",
  );
  assert(distantObserver.memories.length === 0, "distant observer must not learn");

  // Unverified observer visiting an EMPTY clearing must NOT verify or propagate false knowledge
  youngObserver.x = spot.x;
  youngObserver.y = spot.y;
  youngObserver.hunger = 82;
  const thirdBystander = world.creatures[3];
  thirdBystander.x = spot.x + 24;
  thirdBystander.y = spot.y;
  thirdBystander.memories = [];
  for (let i = 0; i < 20; i++) {
    stepWorld(world, SIM_CONFIG.FIXED_DT);
  }
  assert(thirdBystander.memories.length === 0, "empty visit must not trigger false learning");

  // Now place berries so youngObserver personally eats & verifies the observed spot
  divinePlaceFood(world, spot.x, spot.y);
  youngObserver.x = spot.x - 6;
  youngObserver.y = spot.y;
  youngObserver.hunger = 82;
  for (let i = 0; i < 35; i++) {
    stepWorld(world, SIM_CONFIG.FIXED_DT);
  }
  const verifiedMem = youngObserver.memories.find((m) => m.category === "food");
  assert(verifiedMem !== undefined && verifiedMem.personallyVerified, "eating at spot verifies memory");
  if (verifiedMem) {
    assert(verifiedMem.learnedFromId === demonstrator.id, "verification preserves original provenance");
  }
});

Deno.test("multi-generation knowledge transmission and witnessed loss respect local perception", () => {
  const world = createInitialWorld(950);
  world.foods = [];
  world.trees = [];

  const g1 = world.creatures[0];
  const g2 = world.creatures[1];
  const g3 = world.creatures[2];
  const distant = world.creatures[3];

  const spot = findNearestLandPoint(world, 600, 440);
  g1.x = spot.x - 6;
  g1.y = spot.y;
  g2.x = spot.x + 20;
  g2.y = spot.y;
  g2.ageSeconds = 8;
  // Keep G3 far away while G1 eats so G3 only learns from G2 later
  g3.x = spot.x + 250;
  g3.y = spot.y;
  g3.ageSeconds = 8;
  distant.x = spot.x + 360;
  distant.y = spot.y;

  // G1 eats -> G2 observes
  divinePlaceFood(world, spot.x, spot.y);
  g1.hunger = 85;
  g2.hunger = 10;
  g3.hunger = 10;
  for (let i = 0; i < 30; i++) stepWorld(world, SIM_CONFIG.FIXED_DT);
  assert(g2.memories.length === 1 && !g2.memories[0].personallyVerified, "G2 observed G1");
  assert(g3.memories.length === 0, "G3 did not observe G1 from afar");

  // G3 now accompanies G2; G2 personally eats -> G3 observes G2
  divinePlaceFood(world, spot.x, spot.y);
  g2.x = spot.x - 6;
  g2.y = spot.y;
  g2.hunger = 85;
  g3.x = spot.x + 22;
  g3.y = spot.y;
  for (let i = 0; i < 30; i++) stepWorld(world, SIM_CONFIG.FIXED_DT);
  assert(g2.memories[0].personallyVerified, "G2 verified knowledge");
  assert(g3.memories.length === 1 && g3.memories[0].learnedFromId === g2.id, "G3 observed G2");

  // Witnessed loss affects nearby attached companion but not distant creature
  const bondG2G1 = upsertSocialBond(g2, g1.id, world.simTimeSeconds, true);
  bondG2G1.attachment = 80;
  const bondDist = upsertSocialBond(distant, g1.id, world.simTimeSeconds, true);
  bondDist.attachment = 80;

  const g2StressBefore = g2.affect.stress;
  const distStressBefore = distant.affect.stress;
  g2.x = g1.x + 25;
  g2.y = g1.y;
  g1.hunger = 100;
  g1.health = 0.1;
  stepWorld(world, SIM_CONFIG.FIXED_DT);

  assert(g2.affect.stress > g2StressBefore + 5, "nearby attached companion responds to witnessed loss");
  assert(
    Math.abs(distant.affect.stress - distStressBefore) < 1.5,
    "distant creature must not have omniscient knowledge of death",
  );
});

Deno.test("Phase 2 ecosystem stays stable and deterministic across simulation speeds", () => {
  const w1 = createInitialWorld(2027);
  const w4 = createInitialWorld(2027);
  const c1 = new SimulationClock();
  const c4 = new SimulationClock();
  c1.setSpeed(1);
  c4.setSpeed(4);

  for (let i = 0; i < 600; i++) {
    c1.advance(0.05, (dt) => stepWorld(w1, dt));
  }
  for (let i = 0; i < 150; i++) {
    c4.advance(0.05, (dt) => stepWorld(w4, dt));
  }
  assert(
    w1.creatures[0].x === w4.creatures[0].x &&
      w1.creatures[0].socialBonds.length === w4.creatures[0].socialBonds.length,
    "social bonds and positions remain identical across 1x and 4x speeds",
  );

  // Extended 12-day run check
  for (let i = 0; i < Math.floor(720 / SIM_CONFIG.FIXED_DT); i++) {
    stepWorld(w1, SIM_CONFIG.FIXED_DT);
  }
  assert(w1.creatures.length >= 2 && w1.creatures.length <= SIM_CONFIG.HARD_POPULATION_CAP, "stable population");
  assert(w1.totalBirths >= 1, "reproduction remains healthy");
});

Deno.test("resource conservation: atomic ground -> carried -> hearth -> consumed preserves total physical food", () => {
  const world = createInitialWorld(1001);
  world.foods = [];
  world.trees = [];

  const a = world.creatures[0];
  const b = world.creatures[1];
  const land = findNearestLandPoint(world, 500, 420);
  a.x = land.x;
  a.y = land.y;

  divinePlaceFood(world, land.x, land.y);
  const foodId = world.foods[0].id;
  assert(getTotalPhysicalFood(world) === 1, "starts with 1 ground berry");

  const picked = pickupGroundFood(world, a, foodId);
  assert(picked !== null && world.foods.length === 0 && a.carriedFood !== null, "picked up atomically");
  assert(getTotalPhysicalFood(world) === 1, "total physical food unchanged on pickup");

  const hearth = createHearthWithCarriedFood(world, a, land.x, land.y, new Rng(11));
  assert(hearth !== null && a.carriedFood === null && hearth.storedFood.length === 1, "deposited into new hearth");
  assert(getTotalPhysicalFood(world) === 1, "total physical food unchanged on deposit");

  b.hunger = 70;
  const eaten = consumeHearthFood(world, b, hearth!);
  assert(eaten !== null && hearth!.storedFood.length === 0, "consumed from hearth");
  assert(b.hunger < 70, "nourishment applied once");
  assert(getTotalPhysicalFood(world) === 0, "total physical food decreases on consumption");

  // Drop path also preserves resource identity & count
  divinePlaceFood(world, land.x, land.y);
  const id2 = world.foods[0].id;
  pickupGroundFood(world, a, id2);
  const dropped = dropCarriedFood(world, a);
  assert(dropped !== null && dropped.id === id2 && getTotalPhysicalFood(world) === 1, "drop preserves id and total");
});

Deno.test("claims, deposit reservations, spoilage, abandonment, and duplicate resource ID rejection", () => {
  const world = createInitialWorld(1002);
  world.foods = [];
  world.trees = [];

  const a = world.creatures[0];
  const b = world.creatures[1];
  const land = findNearestLandPoint(world, 460, 420);
  divinePlaceFood(world, land.x, land.y);
  const fid = world.foods[0].id;

  assert(claimFoodResource(world, fid, a.id), "creature A claims berry");
  assert(isFoodClaimedByOther(world, fid, b.id), "creature B sees claim");
  assert(!claimFoodResource(world, fid, b.id), "creature B cannot double-claim");

  // Create hearth & fill to capacity - 1
  pickupGroundFood(world, a, fid);
  const hearth = createHearthWithCarriedFood(world, a, land.x, land.y, new Rng(22))!;
  assert(hearth !== null, "hearth created");

  for (let i = 0; i < SIM_CONFIG.HEARTH_CAPACITY - 2; i++) {
    divinePlaceFood(world, land.x, land.y);
    pickupGroundFood(world, a, world.foods[0].id);
    depositCarriedFoodToHearth(world, a, hearth);
  }
  assert(getAvailableHearthSlots(world, hearth, b.id) === 1, "1 slot remaining");
  assert(reserveHearthDeposit(world, hearth, a.id), "A reserves last slot");
  assert(!reserveHearthDeposit(world, hearth, b.id), "B blocked by reservation");

  // Spoilage removes expired berries & updates totalSpoiled
  const beforeCount = hearth.storedFood.length;
  world.simTimeSeconds += SIM_CONFIG.STORED_FOOD_LIFETIME_SECONDS + 10;
  updateHearthsAndSpoilage(world);
  assert(hearth.storedFood.length === 0 && hearth.totalSpoiled === beforeCount, "stored berries spoil on schedule");

  // Abandonment after inactivity period
  world.simTimeSeconds += SIM_CONFIG.HEARTH_ABANDONMENT_SECONDS + 5;
  assert(getHearthStatus(world, hearth) === "Abandoned", "empty unused hearth becomes Abandoned");

  // Duplicate physical resource IDs are rejected by deserializeSave
  divinePlaceFood(world, land.x, land.y);
  const badSave = serializeWorld(world);
  badSave.world.creatures[0].carriedFood = {
    resourceId: badSave.world.foods[0].id,
    source: "divine",
    nutrition: 50,
    hue: 45,
    createdAt: 0,
    pickedUpAt: 0,
  };
  const rejected = deserializeSave(JSON.stringify(badSave));
  assert(!rejected.ok, "duplicate physical food resource ID must be rejected on load");
});

Deno.test("work metabolic costs and emergency interruption protect creature survival", () => {
  const world = createInitialWorld(1003);
  world.foods = [];
  world.trees = [];

  const c = world.creatures[0];
  const land = findNearestLandPoint(world, 540, 400);
  c.x = land.x;
  c.y = land.y;
  divinePlaceFood(world, land.x, land.y);
  pickupGroundFood(world, c, world.foods[0].id);
  c.activity = "Carrying food to hearth";

  const mult = getWorkMetabolicMultipliers(world, c);
  assert(mult.energy === SIM_CONFIG.CARRY_ENERGY_MULTIPLIER, "carrying energy multiplier active");
  assert(mult.hunger === SIM_CONFIG.CARRY_HUNGER_MULTIPLIER, "carrying hunger multiplier active");

  // Trigger urgent hunger while carrying -> creature eats its own carried berry
  c.hunger = SIM_CONFIG.WORK_ABORT_HUNGER + 5;
  c.thirst = 10;
  c.energy = 80;
  stepWorld(world, SIM_CONFIG.FIXED_DT);
  assert(c.carriedFood === null, "carried berry consumed on hunger abort");
  assert(String(c.activity) === "Eating", "creature transitioned to Eating");
  assert(c.hunger < SIM_CONFIG.WORK_ABORT_HUNGER, "hunger relieved by carried berry");
});

Deno.test("ecological rhythm fluctuates deterministically between fertile peak and lean floor", () => {
  const world = createInitialWorld(1004);
  world.simTimeSeconds = 0;
  assert(
    Math.abs(getFertilityMultiplier(world) - SIM_CONFIG.RHYTHM_FERTILE_PEAK) < 1e-6,
    "starts at fertile peak",
  );
  assert(getEcologicalPhase(world) === "Fertile", "initial phase is Fertile");

  world.simTimeSeconds = SIM_CONFIG.RHYTHM_CYCLE_SECONDS * 0.5;
  assert(
    Math.abs(getFertilityMultiplier(world) - SIM_CONFIG.RHYTHM_LEAN_FLOOR) < 1e-6,
    "half-cycle hits lean floor",
  );
  assert(getEcologicalPhase(world) === "Lean", "half-cycle phase is Lean");

  world.simTimeSeconds = SIM_CONFIG.RHYTHM_CYCLE_SECONDS;
  assert(
    Math.abs(getFertilityMultiplier(world) - SIM_CONFIG.RHYTHM_FERTILE_PEAK) < 1e-6,
    "full cycle returns to fertile peak",
  );
});

Deno.test("young creatures leave hearth reserves untouched while ground food exists on the map", () => {
  const world = createInitialWorld(1005);
  world.foods = [];
  world.trees = [];

  const adult = world.creatures[0];
  const young = world.creatures[1];
  const land = findNearestLandPoint(world, 500, 420);
  adult.x = land.x;
  adult.y = land.y;
  young.x = land.x + 8;
  young.y = land.y;
  young.ageSeconds = 10; // Young

  // Stock a hearth right next to the young creature
  divinePlaceFood(world, land.x, land.y);
  pickupGroundFood(world, adult, world.foods[0].id);
  const hearth = createHearthWithCarriedFood(world, adult, land.x, land.y, new Rng(33))!;
  assert(hearth.storedFood.length === 1, "hearth stocked with 1 berry");

  // Place a ground berry elsewhere on the map; hungry young should NOT touch the hearth
  const farLand = findNearestLandPoint(world, 200, 200);
  divinePlaceFood(world, farLand.x, farLand.y);
  young.hunger = 80;
  young.thirst = 10;
  for (let i = 0; i < 20; i++) stepWorld(world, SIM_CONFIG.FIXED_DT);
  assert(
    hearth.storedFood.length === 1,
    "young creature must not eat from hearth while ground food exists on the map",
  );

  // Remove all ground food from the map; now the hungry young can eat from the hearth
  world.foods = [];
  young.x = land.x + 6;
  young.y = land.y;
  young.hunger = 80;
  for (let i = 0; i < 25; i++) stepWorld(world, SIM_CONFIG.FIXED_DT);
  assert(
    hearth.storedFood.length === 0,
    "young creature eats from hearth once ground food is gone from the map",
  );
});

Deno.test("seasons progress deterministically across the 600s ecological cycle", () => {
  const world = createInitialWorld(1401);
  world.simTimeSeconds = 0;
  assert(getCurrentSeason(world) === "Spring", "starts in Spring");

  world.simTimeSeconds = SIM_CONFIG.RHYTHM_CYCLE_SECONDS * 0.3;
  assert(getCurrentSeason(world) === "Summer", "0.3 cycle is Summer");

  world.simTimeSeconds = SIM_CONFIG.RHYTHM_CYCLE_SECONDS * 0.6;
  assert(getCurrentSeason(world) === "Autumn", "0.6 cycle is Autumn");

  world.simTimeSeconds = SIM_CONFIG.RHYTHM_CYCLE_SECONDS * 0.85;
  assert(getCurrentSeason(world) === "Winter", "0.85 cycle is Winter");
});

Deno.test("hearth shelter protects creatures during ColdSnap and triggers sheltering behavior", () => {
  const world = createInitialWorld(1402);
  world.foods = [];
  world.trees = [];

  const land = findNearestLandPoint(world, 600, 420);
  const sheltered = world.creatures[0];
  const exposed = world.creatures[1];

  sheltered.x = land.x + 12;
  sheltered.y = land.y;
  sheltered.hunger = 15;
  sheltered.thirst = 15;
  sheltered.energy = 70;
  sheltered.affect.stress = 10;

  exposed.x = land.x + 320;
  exposed.y = land.y;
  exposed.hunger = 15;
  exposed.thirst = 15;
  exposed.energy = 70;
  exposed.affect.stress = 10;

  // Establish a hearth next to `sheltered`
  divinePlaceFood(world, land.x, land.y);
  pickupGroundFood(world, sheltered, world.foods[0].id);
  const hearth = createHearthWithCarriedFood(world, sheltered, land.x, land.y, new Rng(77))!;
  assert(hearth !== null, "hearth established");

  // Force a ColdSnap
  world.weather = {
    kind: "ColdSnap",
    intensity: 1,
    remainingSeconds: 60,
    temperatureC: -1,
  };

  assert(
    getCreatureShelterStatus(world, sheltered).source === "hearth",
    "creature near hearth is hearth-sheltered",
  );
  assert(
    getCreatureShelterStatus(world, exposed).source === "none",
    "distant creature is exposed",
  );

  for (let i = 0; i < 40; i++) {
    stepWorld(world, SIM_CONFIG.FIXED_DT);
  }

  assert(
    sheltered.affect.stress < exposed.affect.stress,
    "hearth-sheltered creature accumulates less cold-snap stress than exposed creature",
  );
  assert(
    sheltered.activity === "Sheltering",
    "creature near hearth enters Sheltering activity during ColdSnap",
  );
});

Deno.test("save schema v4 migrates cleanly to v5 with initialized weather and season", () => {
  const world = createInitialWorld(1403);
  const v4Payload = {
    schemaVersion: 4,
    savedAtIso: new Date().toISOString(),
    world: {
      ...structuredClone(world),
      weather: undefined,
      lastSeason: undefined,
    },
  };
  const res = deserializeSave(JSON.stringify(v4Payload));
  assert(res.ok, "v4 save deserializes cleanly");
  if (res.ok) {
    assert(res.save.schemaVersion === 5, "migrated to schemaVersion 5");
    assert(res.migrated === true, "marked as migrated");
    assert(res.save.world.weather !== undefined, "weather initialized on migration");
    assert(res.save.world.lastSeason === "Spring", "season initialized on migration");
  }
});


Deno.test("Phase 5: emergent roles derive organically from traits and lived experience", () => {
  const world = createInitialWorld(505);
  const c = world.creatures[0];

  // Make creature an Explorer via high curiosity, speed, and personal memories
  c.traits.curiosity = 0.92;
  c.traits.speedGene = 1.2;
  reinforceMemory(c, "food", c.x + 80, c.y, 1, 0.4);
  reinforceMemory(c, "water", c.x - 80, c.y, 2, 0.4);
  reinforceMemory(c, "restorative", c.x, c.y + 80, 3, 0.4);
  const explorerRole = getEmergentRole(world, c);
  assert(
    explorerRole.role === "Explorer",
    `expected Explorer, got ${explorerRole.role}`,
  );

  // Make creature an Elder Keeper when Elder with >= 4 memories
  c.ageSeconds = c.traits.maxAgeSeconds * 0.82;
  reinforceMemory(c, "food", c.x + 140, c.y + 40, 4, 0.4);
  const elderRole = getEmergentRole(world, c);
  assert(
    elderRole.role === "Elder Keeper",
    `expected Elder Keeper, got ${elderRole.role}`,
  );
});

Deno.test("Phase 5: dynamic hearth reserves scale with household size and season, and bands emerge", () => {
  const world = createInitialWorld(506);
  const founder = world.creatures[0];
  const companion = world.creatures[1];
  const food = world.foods[0];

  pickupGroundFood(world, founder, food.id);
  const hearth = createHearthWithCarriedFood(world, founder, founder.x, founder.y, new Rng(506));
  assert(hearth !== null, "expected hearth to be created");

  // Single member in Spring
  devSetSeason(world, "Spring");
  const baseTarget = getDynamicHearthReserveTarget(world, hearth!);

  // Add second affiliated member -> band emerges and reserve target increases
  companion.hearthAssociations.push({
    hearthId: hearth!.id,
    familiarity: 40,
    lastSeenAt: world.simTimeSeconds,
    lastKnownFoodCount: 1,
    lastUsedAt: world.simTimeSeconds,
  });
  const twoMemberTarget = getDynamicHearthReserveTarget(world, hearth!);
  assert(
    twoMemberTarget > baseTarget,
    `expected target to grow with members (${twoMemberTarget} > ${baseTarget})`,
  );

  const band = getBandForHearth(world, hearth!);
  assert(band !== null && band.memberIds.length >= 2, "expected emergent band with >= 2 members");
  assert(getCreatureBand(world, companion)?.hearthId === hearth!.id, "expected companion to belong to hearth band");

  // Winter increases target reserve further
  devSetSeason(world, "Winter");
  const winterTarget = getDynamicHearthReserveTarget(world, hearth!);
  assert(
    winterTarget >= twoMemberTarget,
    `expected winter target (${winterTarget}) >= spring target (${twoMemberTarget})`,
  );
});

Deno.test("Phase 5: lineage tree resolves parents, siblings, and children across living and lineage records", () => {
  const world = createInitialWorld(507);
  const parentA = world.creatures[0];
  const parentB = world.creatures[1];

  // Create two siblings manually in lineage + living state
  const child1 = world.creatures[2];
  const child2 = world.creatures[3];
  child1.parentIds = [parentA.id, parentB.id];
  child1.generation = 2;
  child2.parentIds = [parentA.id, parentB.id];
  child2.generation = 2;
  world.lineage[child1.id].parentIds = [parentA.id, parentB.id];
  world.lineage[child2.id].parentIds = [parentA.id, parentB.id];

  const tree = getLineageData(world, child1.id);
  assert(tree !== null, "expected lineage data");
  assert(tree!.parents.length === 2, `expected 2 parents, got ${tree!.parents.length}`);
  assert(tree!.siblings.some((s) => s.id === child2.id), "expected child2 as sibling");

  const parentTree = getLineageData(world, parentA.id);
  assert(parentTree !== null && parentTree.children.length === 2, "expected parentA to have 2 children");
});


Deno.test("v1.0: divine economy tracks devotion, era progression, and rain blessing", () => {
  const world = createInitialWorld(601);
  assert(getDevotion(world) === 45, "expected initial devotion of 45");
  assert(getWorldEra(world) === "Age of Awakening", "expected Age of Awakening");

  const fx: Array<{ kind: string; x: number; y: number }> = [];
  const res = divineSummonRain(world, world.creatures[0].x, world.creatures[0].y, fx as never);
  assert(res.ok, "expected rain blessing to succeed");
  assert(world.weather?.kind === "Rain", "expected weather to become Rain");
  assert((world.miraclesWitnessed ?? 0) >= 1, "expected nearby beings to witness rain miracle");
});

Deno.test("v1.0: Wild Stalker spawns, is banished by Lightning Smite, and inspires awe", () => {
  const world = createInitialWorld(602);
  const stalker = spawnStalker(world, new Rng(602));
  assert(stalker !== null, "expected stalker to spawn");
  assert((world.predators?.length ?? 0) === 1, "expected 1 active predator");

  const fx: Array<{ kind: string; x: number; y: number }> = [];
  const smite = divineSmite(world, stalker!.x, stalker!.y, fx as never);
  assert(smite.ok && smite.banished === 1, "expected lightning smite to banish stalker");
  assert((world.predators?.length ?? 0) === 0, "expected 0 active predators after smite");

  // Devotion spending respects balance
  world.devotion = 2;
  assert(!spendDivinePower(world, "smite"), "expected smite to fail when devotion < 10");
});


Deno.test("Sanctuary: contributions upgrade stages and unlock real valley bonuses", () => {
  const world = createInitialWorld(701);
  const s = ensureSanctuary(world);
  assert(s.stage === 0, "expected initial Sanctuary stage 0");
  assert(getSanctuaryBonuses(world).devotionPerSec === 0, "stage 0 has no devotion bonus");

  const fx: Array<{ kind: string; x: number; y: number }> = [];
  for (let i = 0; i < 5; i++) {
    contributeToSanctuary(world, "Tester", fx as never);
  }
  assert(s.stage === 1, `expected stage 1 (Stone Cairn) after 5 contributions, got ${s.stage}`);
  assert(
    getSanctuaryBonuses(world).deterrenceRadiusBonus > 1,
    "expected Stone Cairn to boost hearthfire deterrence radius",
  );
  assert(
    getSanctuaryBonuses(world).devotionPerSec > 0,
    "expected Stone Cairn to grant passive devotion",
  );
});
