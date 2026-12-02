# Project Genesis

> *A 2D hearth-and-survival god sandbox where you watch over a living valley, guide autonomous beings through seasons and threats, and help them raise the Great Sanctuary.*

## Prerequisites

- [Deno](https://deno.com/) (tested on Deno 2.9.7)
- A modern web browser (no paid APIs, external services, accounts, or cloud dependencies)

## Launching the Game

From the project directory:

```powershell
deno task dev
```

Then open [http://127.0.0.1:5173](http://127.0.0.1:5173) in your browser.

### Useful Commands

- `deno task check` — Run strict TypeScript typechecking across app and tests
- `deno task test` — Run headless simulation and persistence tests (`28` tests)
- `deno task build` — Bundle the browser script to `dist/main.js`

## How to Play

Your valley begins with grass, meadows, freshwater ponds, fruit-bearing trees, a dormant **Sanctuary Foundation**, and five first-generation beings.

Each being lives autonomously—foraging for wild berries, drinking from ponds, resting, forming bonds, raising new generations, stocking shared **Hearths** in good times, sheltering during harsh weather, and working together to build the **Great Sanctuary** at the heart of the valley.

### Core Loops
- **Hearths & Seasons**: Trees drop wild berries on a seasonal rhythm (`Spring`, `Summer`, `Autumn`, `Winter`) affected by weather (`Clear`, `Rain`, `Dry Spell`, `Cold Snap`). Well-fed beings voluntarily stock Hearths with surplus berries and shelter by their glowing firelight at night and during cold snaps.
- **Wild Stalkers**: Shadow predators occasionally prowl into the valley. Stalkers fear active Hearth firelight and the Sanctuary's glow—protect isolated beings with **Smite (`8`)** or help them establish safe Hearths.
- **Devotion (`✦`)**: Thriving beings, active Hearths, the Sanctuary, and witnessed miracles generate Devotion, which you spend on divine interventions.
- **The Great Sanctuary**: When beings are well-fed, rested, and safe, they travel to the center of the valley to raise a 5-stage monument (*Foundation → Stone Cairn → Glowing Shrine → Valley Beacon → Great Sanctuary*). Each stage permanently expands Stalker-repelling safe light, boosts wild berry fertility, and increases Devotion.

### Divine Tools (Bottom Toolbar or Keys `1`–`8`)

- **Observe (`1`)**: Inspect beings or hearths, rename them, follow them, or open the interactive **Lineage Tree** (`Tree`).
- **Food (`2`)** (`4✦`): Place golden berries on dry land.
- **Tree (`3`)** (`6✦`): Plant a fruit-bearing tree (provides wild berries and partial canopy shelter).
- **Water (`4`)** (`8✦`): Paint or expand freshwater ponds.
- **Spawn (`5`)** (`15✦`): Bring a new first-generation being into the valley.
- **Heal (`6`)** (`8✦`): Restore a being's health and ease hunger, thirst, and fatigue.
- **Rain (`7`)** (`12✦`): Summon a blessing of Rain (clears dry spells, boosts berry growth, inspires awe).
- **Smite (`8`)** (`10✦`): Strike with lightning to banish Wild Stalkers and inspire awe in nearby beings.

### Controls & Dev Tools

- **Pan / Zoom**: Drag or `WASD` / Arrow keys to pan · Mouse wheel to zoom
- **Time**: `Space` to pause/resume · `0.5×`, `1×`, `2×`, `4×` speed
- **Dev Menu**: Click **Dev** in the top-right bar to switch Seasons/Weather on demand, spawn a Wild Stalker, or toggle **∞ Devotion** for free sandbox play.
- **Persistence**: Auto-saves to browser `localStorage` every 30 seconds and on tab close, with manual Save/Load and JSON Export/Import. Time never advances while the tab is closed.
