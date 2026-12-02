# Project Genesis

> *A personal, evolving 2D sandbox world where you act as creator, observer, caretaker, and occasional divine interventionist.*

## Prerequisites

- [Deno](https://deno.com/) (tested on Deno 2.9.7 with TypeScript 6.0.3)
- A modern web browser (no paid APIs, external AI services, accounts, or cloud dependencies)

## Launching the Game

From the project directory (`C:\Users\omgur\.gemini\antigravity\scratch\project-genesis`):

```powershell
deno task dev
```

Then open [http://127.0.0.1:5173](http://127.0.0.1:5173) in your browser.

### Other Useful Commands

- `deno task check` — Run strict TypeScript typechecking across application and test files
- `deno task test` — Run headless simulation and persistence tests
- `deno task build` — Bundle the browser script to `dist/main.js`

## How to Play

Your world begins as a tranquil valley with grass, meadow clearings, freshwater ponds, fruit-bearing trees, and five first-generation beings.

Each being lives autonomously—wandering, seeking water when thirsty, foraging for berries when hungry, resting when tired, bonding to bring new generations into the world, and eventually passing away from old age or hardship.

### Divine Tools (Bottom Toolbar or Keys `1`–`6`)

- **Observe (`1`)**: Default mode. Click any creature to inspect its life, needs, traits, and parents; drag to pan.
- **Food (`2`)**: Place nourishing golden berries on dry land.
- **Tree (`3`)**: Plant a new tree on dry land (trees periodically drop wild berries nearby).
- **Water (`4`)**: Paint or expand freshwater ponds and streams.
- **Spawn (`5`)**: Bring a new Generation-1 being into the world.
- **Heal (`6`)**: Click on a creature to restore its health and ease hunger, thirst, and fatigue.

### Camera, Observation & Time Controls

- **Pan**: Drag with left mouse (in Observe mode), middle/right mouse anytime, or `WASD` / Arrow keys
- **Zoom**: Mouse wheel
- **Pause / Resume**: `Space` or top-bar `❚❚ / ▶` button
- **Simulation Speed**: `0.5×`, `1×`, `2×`, or `4×`
- **Follow Creature**: Click **Follow** inside the Creature Inspector panel
- **Rename Creature**: Click the **✎** icon next to a living creature's name in the Inspector (`max 18` chars; keeps ID, ancestry, bonds, and memory provenance intact)
- **Social Bonds & Memory Provenance**: Inspect primary caregiver, living offspring, familiarity/attachment percentages, and whether each remembered place was discovered personally or learned by observing another creature (and whether it has been personally verified)
- **Hearths & Provisioning**: Well-fed beings can pick up surplus berries (visibly carried in front of them) and deposit them at familiar restful spots to establish or stock shared **Hearths**. Click any hearth on the canvas to open the **Hearth Inspector** (reserve/capacity, status, founder, contributors, spoilage, and inline rename `✎`).
- **Valley Rhythm**: The top bar displays the current ecological phase (`Fertile`, `Declining`, `Lean`, `Recovering`) and wild berry fertility multiplier (`0.55×`–`1.30×`). Divine food placement is unaffected by the rhythm.
- **Optional Social & Memory Overlay (Debug)**: Click **Map** inside the Creature Inspector panel to visualize a selected creature's remembered places (solid vs. dashed for unverified), social bond lines, caregiver proximity ring, hearth rings/preferred hearth tether, and current destination (disabled by default)
- **Ambient Chimes**: Toggle `🔊 / 🔇` in the top bar for quiet procedural audio cues

## Saving and Loading

- **Auto-save**: The world automatically saves to browser `localStorage` every 30 seconds and when closing the tab.
- **Save / Load**: Manually save or restore your local world from the top bar.
- **Export / Import**: Download your world as a versioned `.json` file (`schemaVersion: 4`) or import a previously exported world. Older `schemaVersion: 1`, `2`, and `3` saves are automatically backed up and migrated sequentially.
- **New World**: Prompts for confirmation and backs up the prior local save to a secondary backup slot before generating a fresh world.
- Simulation time **never advances** while the game is closed.
