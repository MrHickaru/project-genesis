export type TileKind = "grass" | "meadow" | "water";

export type DivineTool =
  | "inspect"
  | "food"
  | "tree"
  | "water"
  | "spawn"
  | "heal"
  | "rain"
  | "smite";

export type WorldEra =
  | "Age of Awakening"
  | "Age of Hearths"
  | "Age of Kin"
  | "Age of Devotion";

export interface Predator {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number;
  health: number; // 0..100
  energy: number; // 0..100
  ageSeconds: number;
  maxAgeSeconds: number;
  targetCreatureId: string | null;
  state: "prowling" | "stalking" | "fleeing";
}

export interface SanctuaryState {
  x: number;
  y: number;
  /** 0: Foundation, 1: Stone Cairn, 2: Glowing Shrine, 3: Valley Beacon, 4: Great Sanctuary */
  stage: number;
  progress: number;
  totalContributions: number;
}

export type CreatureActivity =
  | "Wandering"
  | "Seeking water"
  | "Drinking"
  | "Seeking food"
  | "Eating"
  | "Resting"
  | "Seeking companion"
  | "Bonding"
  | "Accompanying caregiver"
  | "Seeking familiar companion"
  | "Resting near companion"
  | "Waiting for offspring"
  | "Seeking surplus food"
  | "Carrying food to hearth"
  | "Seeking shelter"
  | "Sheltering"
  | "Fleeing danger"
  | "Building sanctuary";

export type LifeStage = "Young" | "Adult" | "Elder";

export type EmergentRole =
  | "Provider"
  | "Explorer"
  | "Caretaker"
  | "Elder Keeper"
  | "Wanderer";

export interface RoleAssessment {
  role: EmergentRole;
  reason: string;
  /** 0..1 gentle affinity strength */
  strength: number;
}

export interface BandInfo {
  hearthId: string;
  name: string;
  hue: number;
  memberIds: string[];
}

export type EventCategory =
  | "birth"
  | "death"
  | "divine"
  | "milestone"
  | "social"
  | "hearth"
  | "ecology";

export type EcologicalPhase = "Fertile" | "Declining" | "Lean" | "Recovering";

export type Season = "Spring" | "Summer" | "Autumn" | "Winter";

export type WeatherKind = "Clear" | "Rain" | "DrySpell" | "ColdSnap";

export interface WeatherState {
  kind: WeatherKind;
  /** 0..1 smooth visual/effect intensity */
  intensity: number;
  remainingSeconds: number;
  /** Ambient temperature in Celsius */
  temperatureC: number;
}

export type HearthStatus = "Active" | "Quiet" | "Abandoned";

export interface StoredBerry {
  resourceId: string;
  source: "natural" | "divine";
  nutrition: number;
  hue: number;
  createdAt: number;
  depositedAt: number;
  expiresAt: number;
}

export interface HearthContributor {
  creatureId: string;
  depositedCount: number;
  lastDepositAt: number;
}

export interface Hearth {
  id: string;
  name: string;
  x: number;
  y: number;
  createdAt: number;
  createdById: string;
  storedFood: StoredBerry[];
  lastDepositAt: number;
  lastConsumptionAt: number;
  lastMeaningfulUseAt: number;
  totalDeposited: number;
  totalConsumed: number;
  totalSpoiled: number;
  contributors: HearthContributor[];
}

export interface HearthAssociation {
  hearthId: string;
  familiarity: number; // 0..100
  lastSeenAt: number;
  lastKnownFoodCount: number;
  lastUsedAt: number;
}

export interface CarriedFood {
  resourceId: string;
  source: "natural" | "divine";
  nutrition: number;
  hue: number;
  createdAt: number;
  pickedUpAt: number;
  expiresAt?: number;
}

export interface ProvisioningTask {
  targetFoodId: string | null;
  targetHearthId: string | null;
  candidateHearthPosition?: { x: number; y: number };
  startedAt: number;
  lastProgressAt: number;
  lastDist?: number;
}

export interface ResourceClaim {
  resourceId: string;
  creatureId: string;
  expiresAt: number;
}

export interface DepositReservation {
  hearthId: string;
  creatureId: string;
  expiresAt: number;
}

export type MemoryCategory = "food" | "water" | "restorative" | "distress";

export type MemoryOrigin = "personal" | "observed" | "legacy";

export interface SpatialMemory {
  id: string;
  category: MemoryCategory;
  x: number;
  y: number;
  /** 0..1: salience/strength from repeated reinforcement minus decay */
  strength: number;
  /** 0..1: reliability based on whether resource/outcome was still present */
  reliability: number;
  /** Total reinforcing experiences at this location */
  experiences: number;
  /** Deliberate return visits triggered by this memory */
  visitCount: number;
  lastReinforcedAt: number;
  createdAt: number;
  /** Simulation timestamp until which creature avoids retrying after an empty visit */
  cooldownUntil: number;
  /** Whether reaching strong association has already been logged in the journal */
  milestoneLogged: boolean;
  /** Provenance tracking (Phase 2) */
  origin: MemoryOrigin;
  learnedFromId?: string;
  learnedAt: number;
  personallyVerified: boolean;
}

export interface SocialBond {
  targetId: string;
  familiarity: number; // 0..100
  attachment: number; // 0..100
  sharedTimeSeconds: number;
  lastEncounterAt: number;
  /** Protects biological parents/offspring from ordinary weak-bond eviction */
  isFamily: boolean;
  familiarLogged?: boolean;
  strongLogged?: boolean;
}

export interface ObservationDedupEntry {
  key: string;
  at: number;
}

export type AffectState = "Content" | "Calm" | "Uneasy" | "Distressed";

export interface CreatureAffect {
  comfort: number; // 0..100
  stress: number; // 0..100
  wasDistressed: boolean;
  distressLoggedAt: number;
}

export type JournalKind =
  | "birth"
  | "discovery"
  | "habit"
  | "return"
  | "depleted"
  | "distress"
  | "recovery"
  | "reproduction"
  | "care"
  | "death"
  | "attachment"
  | "familiarity"
  | "social_learn"
  | "verified"
  | "separation"
  | "loss"
  | "hearth"
  | "provisioning"
  | "weather"
  | "shelter"
  | "miracle"
  | "danger";

export interface JournalEntry {
  timeSeconds: number;
  kind: JournalKind;
  text: string;
}

export interface CreatureTraits {
  /** Base movement speed multiplier (e.g. 0.8 .. 1.25) */
  speedGene: number;
  /** Visual & metabolic size multiplier (e.g. 0.82 .. 1.22) */
  sizeGene: number;
  /** Tendency to roam further vs rest sooner (0.1 .. 0.95) */
  curiosity: number;
  /** Lifespan in simulated seconds */
  maxAgeSeconds: number;
  /** Lineage color hue (0 .. 360) */
  hue: number;
  /** Lineage saturation (40 .. 85) */
  saturation: number;
}

export interface Creature {
  id: string;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number; // radians

  ageSeconds: number;
  health: number; // 0..100
  hunger: number; // 0..100 (0 = full, 100 = starving)
  thirst: number; // 0..100 (0 = hydrated, 100 = dehydrated)
  energy: number; // 0..100 (100 = rested, 0 = exhausted)

  traits: CreatureTraits;
  generation: number;
  parentIds: string[];
  offspringCount: number;

  activity: CreatureActivity;
  motivation: string;
  targetX: number | null;
  targetY: number | null;
  targetFoodId: string | null;
  targetMateId: string | null;
  targetMemoryId: string | null;
  actionTimer: number;
  reproductionCooldown: number;
  wanderTimer: number;
  wanderAngle: number;

  affect: CreatureAffect;
  memories: SpatialMemory[];
  journal: JournalEntry[];

  /** Phase 2 social attachment & experiential learning state */
  socialBonds: SocialBond[];
  primaryCaregiverId: string | null;
  socialTargetId: string | null;
  socialCommitTimer: number;
  socialCooldownUntil: number;
  parentWaitTimer: number;
  parentWaitCooldownUntil: number;
  recentObservations: ObservationDedupEntry[];

  /** Phase 3 hearth & provisioning state */
  carriedFood: CarriedFood | null;
  hearthAssociations: HearthAssociation[];
  provisioningTask: ProvisioningTask | null;
  provisioningCooldownUntil: number;
  observedProvisioning: boolean;
  berriesDeposited: number;
  berriesConsumedFromHearths: number;
  firstDepositLogged: boolean;
  firstHearthEstablishedLogged: boolean;

  alive: boolean;
  birthTimeSeconds: number;
  deathTimeSeconds: number | null;
  deathCause: string | null;

  /** Visual-hint timer (seconds) for divine heal glow */
  blessedGlowTimer: number;
}

export interface LineageRecord {
  id: string;
  name: string;
  generation: number;
  parentIds: string[];
  hue: number;
  saturation: number;
  birthTimeSeconds: number;
  deathTimeSeconds: number | null;
  deathCause: string | null;
  offspringCount: number;
  journal?: JournalEntry[];
}

export interface Tree {
  id: string;
  x: number;
  y: number;
  scale: number;
  hueShift: number;
  fruitTimer: number;
}

export interface FoodItem {
  id: string;
  x: number;
  y: number;
  nutrition: number;
  source: "natural" | "divine";
  hue: number;
  ageSeconds: number;
}

export interface WorldEvent {
  id: string;
  timeSeconds: number;
  category: EventCategory;
  message: string;
  creatureId?: string;
}

export interface WorldStats {
  livingCount: number;
  totalBirths: number;
  totalDeaths: number;
  highestGeneration: number;
  simTimeSeconds: number;
}

export interface VisualEffectEvent {
  kind:
    | "food"
    | "tree"
    | "water"
    | "spawn"
    | "heal"
    | "birth"
    | "death"
    | "learn"
    | "pickup"
    | "deposit"
    | "hearth"
    | "rain"
    | "smite"
    | "awe";
  x: number;
  y: number;
  hue?: number;
}

export interface WorldState {
  seed: number;
  rngState: number;
  nextEntityId: number;
  simTimeSeconds: number;
  socialUpdateTimer: number;
  rhythmEpoch: number;
  lastEcologyPhase: EcologicalPhase;
  lastSeason?: Season;
  weather?: WeatherState;
  cols: number;
  rows: number;
  tileSize: number;
  tiles: TileKind[]; // length = cols * rows
  trees: Tree[];
  foods: FoodItem[];
  hearths: Hearth[];
  creatures: Creature[];
  lineage: Record<string, LineageRecord>;
  events: WorldEvent[];
  totalBirths: number;
  totalDeaths: number;
  highestGeneration: number;
  /** v1.0 Divine Economy, Faith & Threats */
  devotion?: number;
  totalDevotionEarned?: number;
  miraclesWitnessed?: number;
  infiniteDevotion?: boolean;
  predators?: Predator[];
  predatorSpawnCooldown?: number;
  sanctuary?: SanctuaryState;
  /** Transient runtime claims/reservations (cleared & rebuilt on load) */
  resourceClaims?: ResourceClaim[];
  depositReservations?: DepositReservation[];
  /** Optional runtime feature flags for controlled A/B tests */
  flags?: {
    enableProvisioning?: boolean;
    enableResourceRhythm?: boolean;
    enableWorkMetabolicCosts?: boolean;
    enableLateYoungProvisioning?: boolean;
    enableWeather?: boolean;
  };
}

export interface SaveFileV1 {
  schemaVersion: 1;
  savedAtIso: string;
  world: WorldState;
}

export interface SaveFileV2 {
  schemaVersion: 2;
  savedAtIso: string;
  world: WorldState;
}

export interface SaveFileV3 {
  schemaVersion: 3;
  savedAtIso: string;
  world: WorldState;
}

export interface SaveFileV4 {
  schemaVersion: 4;
  savedAtIso: string;
  world: WorldState;
}

export interface SaveFileV5 {
  schemaVersion: 5;
  savedAtIso: string;
  world: WorldState;
}

export type SaveFile =
  | SaveFileV1
  | SaveFileV2
  | SaveFileV3
  | SaveFileV4
  | SaveFileV5;
