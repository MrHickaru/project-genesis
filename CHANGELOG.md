# Changelog

## [0.5.0] — Phase 4: Seasons, Weather & Shelter (2026-12-02)

### Added
- **Seasons & Deterministic Weather (`src/sim/weather.ts`, `src/sim/world.ts`)**:
  - 4-season cycle (`Spring`, `Summer`, `Autumn`, `Winter`) aligned deterministically with the `600s` ecological cycle.
  - Deterministic weather transitions (`Clear`, `Rain`, `DrySpell`, `ColdSnap`) with smooth intensity, ambient temperature (°C), Chronicle transition logs, and weather-modulated berry growth & metabolism.
- **Hearth Warmth & Shelter (`src/sim/behavior.ts`, `src/sim/affect.ts`)**:
  - Exposure stress & metabolic penalties during `ColdSnap` and `Rain`, mitigated up to `82%` near active Hearths (`HEARTH_SHELTER_RADIUS = 68px`) and `42%` beneath tree canopies (`TREE_SHELTER_RADIUS = 42px`).
  - Autonomous `"Seeking shelter"` and `"Sheltering"` activities during harsh weather, keeping hearths meaningfully used through winter.
- **Seasonal Visuals, Weather Overlay, HUD & Schema v5 (`src/render/canvasRenderer.ts`, `src/ui/hud.ts`, `src/save/storage.ts`)**:
  - Subtle seasonal ground tints, warm hearth glow halos during Winter/ColdSnap, and screen-space rain streaks, drifting snow, and dry haze.
  - Upgraded top-bar Valley pill to display Season, Weather, and Temperature (`°C`), with fertility multiplier tooltip.
  - Bumped save format to `schemaVersion: 5` with sequential `v1 -> v2 -> v3 -> v4 -> v5` migration.

## [0.4.0] — Phase 3: Hearth & Harvest (2026-12-02)

### Added
- **Hearths & Authoritative Resource Conservation (`src/sim/hearth.ts`)**:
  - Atomic physical food transfers (`ground <-> carried <-> stored -> consumed/spoiled`) under a unified global physical food budget (`MAX_FOOD_ITEMS = 140`, `MAX_TOTAL_STORED_FOOD = 56`).
  - Emergent hearths (`MAX_HEARTHS = 8`, `HEARTH_CAPACITY = 12`, `HEARTH_MIN_SPACING = 128px`) formed only when an eligible well-fed Adult deposits a carried berry at a repeatedly reinforced restorative location (`>= 3` experiences).
  - Open-access hearth consumption (oldest berry first), simulation-time spoilage (`750s`), inactivity abandonment (`600s`) with reclamation when at cap, and transient resource claims & deposit reservations.
- **Voluntary Provisioning & Metabolic Work Costs (`src/sim/behavior.ts`, `src/sim/world.ts`)**:
  - Surplus gathering (`Seeking surplus food`) and physical transport (`Carrying food to hearth`, `0.95×` speed) with work metabolic multipliers (`GATHER_*`, `CARRY_*`) and strict emergency survival interruption (eating carried berry on hunger abort, dropping safely on thirst/energy/stress/death).
  - Optional late-young short-range participation (`>= 75%` Young stage, `<= 96px`, after observing provisioning) alongside independent adult offspring contribution.
  - Local deposit observation allows nearby beings to discover hearths and note provisioning without falsely marking deposits as verified nourishment.
- **Gentle Ecological Rhythm (`src/sim/ecology.ts`)**:
  - Deterministic continuous cosine fertility multiplier (`RHYTHM_CYCLE_SECONDS = 600`, `1.30×` fertile peak to `0.55×` lean floor) modulating natural tree berry production without resetting timers, accumulating cap debt, or affecting divine food.
- **Visuals, Inspectors, Audio & Schema v4 (`src/render/canvasRenderer.ts`, `src/ui/hud.ts`, `src/save/storage.ts`)**:
  - Visible carried berries, natural hearth patches with density-accurate berry piles, subtle fertility ground tint, top-bar Valley ecological pill, Creature Inspector provisioning stats, clickable **Hearth Inspector** (with inline rename `✎`), extended `Map` overlay, and rate-limited pickup/deposit/hearth Web Audio cues.
  - Bumped save format to `schemaVersion: 4` with sequential `v1 -> v2 -> v3 -> v4` migration, duplicate physical resource ID rejection, and safe carried-food recovery.

## [0.3.0] — Phase 2: The First Bonds (2026-11-24)

### Added
- Directional social bonds, local social perception, caregiver proximity & developmental independence, experiential social learning with memory provenance, inline creature renaming, and `schemaVersion: 3` save migration.

## [0.2.0] — Phase 1.5: The First Memories (2026-11-24)

### Added
- Spatial associative memory, primitive affect (`comfort`, `stress`), expressive visual cues, procedural Web Audio, Life Journal, `Map` overlay, and `schemaVersion: 2` save migration.

## [0.1.0] — Phase 1: Genesis (2026-11-24)

### Added
- Initial playable 2D world, 5 autonomous Generation-1 beings, basic heredity, fixed `20 Hz` simulation clock, divine toolbar, Creature Inspector, Chronicle log, and `schemaVersion: 1` persistence.
