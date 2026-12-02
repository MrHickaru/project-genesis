# Project State — Project Genesis

## Current Implementation Status

- **Phase**: Phase 4 — Seasons, Weather & Shelter (`v0.5.0`)
- **Status**: Playable local browser build verified with strict typechecking (`deno task check`) and `22 / 22` simulation & persistence tests (`deno task test`). Published to GitHub (`https://github.com/MrHickaru/project-genesis`).
- **Runtime / Tooling**: Browser-based TypeScript + HTML5 Canvas bundled and served locally via Deno (`2.9.7`).

## Architectural Decisions

- **Authoritative single-location food ownership**: Every berry exists in exactly one state (`world.foods`, `creature.carriedFood`, or `hearth.storedFood`) under `MAX_FOOD_ITEMS = 140` (`MAX_TOTAL_STORED_FOOD = 56`). Transient `resourceClaims` and `depositReservations` prevent contention and are cleared/rebuilt on load.
- **Emergent hearths & voluntary provisioning**: Hearths instantiate only upon the first actual berry deposit at a repeatedly reinforced restorative spot (`>= 3` experiences). Provisioning uses hysteresis (`WORK_START_*` vs `WORK_ABORT_*`) and metabolic multipliers (`CARRY_ENERGY_MULTIPLIER = 1.35`, `CARRY_HUNGER_MULTIPLIER = 1.20`, `CARRY_THIRST_MULTIPLIER = 1.25`) without ever overriding urgent survival.
- **Deterministic ecological rhythm**: `src/sim/ecology.ts` computes a smooth cosine fertility multiplier (`0.55×`–`1.30×` over `600s` cycles) applied to tree berry timers; migrated saves initialize `rhythmEpoch = simTimeSeconds` so they start at fertile peak without resetting world age.
- **Save compatibility (`schemaVersion: 4`)**: Sequential `v1 -> v2 -> v3 -> v4` migration with `localStorage` backups (`project_genesis_backup_phase3_v3`) and duplicate physical resource ID rejection.

## Known Issues & Current Limitations

- **Git not initialized yet**: `git` is not installed on the host machine; prior versions are backed up in `backups/phase-1-baseline/`, `backups/phase-1.5-v0.2.0/`, and `backups/phase-2-v0.3.0/`.
- **Simple local hearth heuristic**: Creatures use a fixed configurable `TARGET_HEARTH_RESERVE = 7` rather than dynamic household censuses.
- **Deferred systems**: Farming, constructed buildings, tools, job classes, ownership/theft, weather/temperature, and day/night cycles remain intentionally unimplemented.

## Next Agreed Development Task

- Proceed to **Phase 5 (`v0.6.0`) — Emergent Roles, Tribes & Lineage** (dynamic hearth reserves, emergent inclinations from genetics + memory, group identity, lineage tree), followed by **Phase 6 (`v0.7.0`) — Divine Powers & Playability Polish**.
