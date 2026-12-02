import { Soundscape } from "./audio/soundscape.ts";
import { InputController } from "./input/controller.ts";
import { Camera } from "./render/camera.ts";
import { CanvasRenderer } from "./render/canvasRenderer.ts";
import { ParticleSystem } from "./render/particles.ts";
import {
  backupWorldInLocalStorage,
  deserializeSave,
  exportWorldToFile,
  loadWorldFromLocalStorage,
  saveWorldToLocalStorage,
} from "./save/storage.ts";
import { SimulationClock } from "./sim/clock.ts";
import { SIM_CONFIG } from "./sim/config.ts";
import { renameHearth } from "./sim/hearth.ts";
import {
  DIVINE_COSTS,
  canAffordDivinePower,
  spendDivinePower,
  triggerMiracleAwe,
} from "./sim/divine.ts";
import { Rng } from "./sim/prng.ts";
import {
  divineSmite,
  divineSummonRain,
  spawnStalker,
} from "./sim/threats.ts";
import { DivineTool, VisualEffectEvent, WorldState } from "./sim/types.ts";
import { devSetSeason, devSetWeather } from "./sim/weather.ts";
import {
  createInitialWorld,
  divineCreateWater,
  divineHealCreature,
  divinePlaceFood,
  divinePlantTree,
  divineSpawnCreature,
  renameCreature,
  stepWorld,
} from "./sim/world.ts";
import { HudController } from "./ui/hud.ts";

function main(): void {
  const canvas = document.getElementById("world-canvas") as HTMLCanvasElement;
  const renderer = new CanvasRenderer(canvas);
  const camera = new Camera();
  const particles = new ParticleSystem();
  const clock = new SimulationClock();
  const sound = new Soundscape();

  let world: WorldState;
  let activeTool: DivineTool = "inspect";
  let selectedCreatureId: string | null = null;
  let selectedHearthId: string | null = null;
  let followingCreature = false;
  let showMemoryOverlay = false;

  const savedOnStart = loadWorldFromLocalStorage();
  if (savedOnStart.ok) {
    world = savedOnStart.save.world;
  } else {
    world = createInitialWorld();
  }

  const centerCamera = () => {
    const rect = canvas.getBoundingClientRect();
    camera.centerOnWorld(
      world.cols * world.tileSize,
      world.rows * world.tileSize,
      rect.width || window.innerWidth,
      rect.height || window.innerHeight,
    );
  };
  centerCamera();

  const hud = new HudController({
    onSelectTool: (tool) => {
      activeTool = tool;
      hud.setActiveTool(tool, canvas);
    },
    onTogglePause: () => {
      const paused = clock.togglePause();
      hud.updateTimeState(paused, clock.speed);
    },
    onSetSpeed: (speed) => {
      clock.setSpeed(speed);
      if (clock.paused) clock.paused = false;
      hud.updateTimeState(clock.paused, clock.speed);
    },
    onToggleSound: () => {
      const enabled = sound.toggle();
      hud.updateSoundState(enabled);
      hud.showToast(enabled ? "Ambient chimes enabled." : "Sound muted.");
    },
    onSave: () => {
      const res = saveWorldToLocalStorage(world);
      if (res) {
        const hhmm = new Date(res.savedAtIso).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        });
        hud.setSaveStatus(`Saved ${hhmm}`);
        hud.showToast("World saved locally.");
      } else {
        hud.showToast("Could not save to local storage.");
      }
    },
    onLoad: () => {
      const res = loadWorldFromLocalStorage();
      if (!res.ok) {
        hud.showToast(res.error);
        return;
      }
      world = res.save.world;
      selectedCreatureId = null;
      followingCreature = false;
      clock.resetAccumulator();
      renderer.markTerrainDirty();
      centerCamera();
      hud.setSaveStatus("Loaded");
      hud.showToast("Saved world restored.");
    },
    onExport: () => {
      exportWorldToFile(world);
      hud.showToast("World exported as JSON.");
    },
    onImportFile: async (file) => {
      const text = await file.text();
      const res = deserializeSave(text);
      if (!res.ok) {
        hud.showToast(`Import failed: ${res.error}`);
        return;
      }
      backupWorldInLocalStorage(world);
      world = res.save.world;
      saveWorldToLocalStorage(world);
      selectedCreatureId = null;
      followingCreature = false;
      clock.resetAccumulator();
      renderer.markTerrainDirty();
      centerCamera();
      hud.setSaveStatus("Imported");
      hud.showToast("World imported successfully.");
    },
    onConfirmNewWorld: () => {
      backupWorldInLocalStorage(world);
      world = createInitialWorld();
      saveWorldToLocalStorage(world);
      selectedCreatureId = null;
      followingCreature = false;
      clock.resetAccumulator();
      renderer.markTerrainDirty();
      centerCamera();
      hud.setSaveStatus("New world");
      hud.showToast("A new world has begun.");
    },
    onSelectCreature: (creatureId) => {
      selectedCreatureId = creatureId;
      if (creatureId) selectedHearthId = null;
      if (!creatureId) {
        followingCreature = false;
      } else {
        const c = world.creatures.find((item) => item.id === creatureId);
        if (c) {
          camera.x = c.x;
          camera.y = c.y;
        }
      }
    },
    onSelectHearth: (hearthId) => {
      selectedHearthId = hearthId;
      if (hearthId) {
        selectedCreatureId = null;
        followingCreature = false;
        const h = world.hearths.find((item) => item.id === hearthId);
        if (h) {
          camera.x = h.x;
          camera.y = h.y;
        }
      }
    },
    onToggleFollow: () => {
      followingCreature = !followingCreature;
    },
    onToggleMemoryOverlay: () => {
      showMemoryOverlay = !showMemoryOverlay;
    },
    onRenameCreature: (creatureId, newName) => {
      const res = renameCreature(world, creatureId, newName);
      if (res.ok && res.name) {
        hud.showToast(`Renamed to ${res.name}.`);
      } else {
        hud.showToast("Please enter a valid name.");
      }
    },
    onRenameHearth: (hearthId, newName) => {
      const res = renameHearth(world, hearthId, newName);
      if (res.ok && res.name) {
        hud.showToast(`Hearth renamed to ${res.name}.`);
      } else {
        hud.showToast("Please enter a valid hearth name.");
      }
    },
    onDevSetSeason: (season) => {
      devSetSeason(world, season);
      hud.showToast(`Dev: Season shifted to ${season}.`);
    },
    onDevSetWeather: (weather) => {
      devSetWeather(world, weather);
      const label =
        weather === "ColdSnap"
          ? "Cold Snap"
          : weather === "DrySpell"
            ? "Dry Spell"
            : weather;
      hud.showToast(`Dev: Weather set to ${label}.`);
    },
    onDevSpawnStalker: () => {
      const rng = new Rng(world.rngState);
      const pred = spawnStalker(world, rng);
      world.rngState = rng.state;
      hud.showToast(
        pred
          ? "A Wild Stalker has entered the valley!"
          : "Could not find land to spawn a Stalker.",
      );
    },
    onDevToggleInfiniteDevotion: () => {
      world.infiniteDevotion = !world.infiniteDevotion;
      hud.showToast(
        world.infiniteDevotion
          ? "Sandbox Mode: Infinite Devotion enabled."
          : "Divine Economy active (Devotion costs enabled).",
      );
    },
  });

  if (savedOnStart.ok) {
    hud.setSaveStatus(savedOnStart.migrated ? "Migrated" : "Restored");
    hud.showToast(
      savedOnStart.migrated
        ? "Your world was safely upgraded to v0.4.0."
        : "Returned to your saved world.",
    );
  }
  hud.setActiveTool(activeTool, canvas);
  hud.updateTimeState(clock.paused, clock.speed);
  hud.updateSoundState(sound.enabled);

  const input = new InputController(canvas, camera, {
    getWorld: () => world,
    getTool: () => activeTool,
    setTool: (tool) => {
      activeTool = tool;
      hud.setActiveTool(tool, canvas);
    },
    onSelectCreature: (id) => {
      selectedCreatureId = id;
      if (!id) followingCreature = false;
    },
    onSelectHearth: (id) => {
      selectedHearthId = id;
    },
    onStopFollow: () => {
      followingCreature = false;
    },
    onTogglePause: () => {
      const paused = clock.togglePause();
      hud.updateTimeState(paused, clock.speed);
    },
    onApplyTool: (tool, wx, wy) => {
      if (tool !== "inspect" && !canAffordDivinePower(world, tool)) {
        hud.showToast(`Not enough Devotion (needs ${DIVINE_COSTS[tool]}✦).`);
        return;
      }
      const aweFx: VisualEffectEvent[] = [];
      switch (tool) {
        case "food": {
          const res = divinePlaceFood(world, wx, wy);
          if (res.effect) {
            spendDivinePower(world, "food");
            particles.emitFromEvent(res.effect);
            triggerMiracleAwe(world, wx, wy, 120, "golden berries appearing from nowhere", 0, aweFx);
            sound.playFood();
          } else if (res.reason) hud.showToast(res.reason);
          break;
        }
        case "tree": {
          const res = divinePlantTree(world, wx, wy);
          if (res.effect) {
            spendDivinePower(world, "tree");
            particles.emitFromEvent(res.effect);
            triggerMiracleAwe(world, wx, wy, 140, "a tree blooming instantaneously", 0, aweFx);
            sound.playTree();
          } else if (res.reason) hud.showToast(res.reason);
          break;
        }
        case "water": {
          const res = divineCreateWater(world, wx, wy);
          if (res.ok) {
            spendDivinePower(world, "water");
            renderer.markTerrainDirty();
            if (res.effect) particles.emitFromEvent(res.effect);
            sound.playWater();
          }
          break;
        }
        case "spawn": {
          const res = divineSpawnCreature(world, wx, wy);
          if (res.effect) {
            spendDivinePower(world, "spawn");
            particles.emitFromEvent(res.effect);
            triggerMiracleAwe(world, wx, wy, 170, "a new being descending into the valley", 3, aweFx);
            sound.playSpawn();
          }
          if (res.creature) selectedCreatureId = res.creature.id;
          else if (res.reason) hud.showToast(res.reason);
          break;
        }
        case "heal": {
          const res = divineHealCreature(world, wx, wy);
          if (res.effect) {
            spendDivinePower(world, "heal");
            particles.emitFromEvent(res.effect);
            triggerMiracleAwe(world, wx, wy, 140, "a radiant healing touch", 3, aweFx);
            sound.playHeal();
          }
          if (res.creature) {
            selectedCreatureId = res.creature.id;
          } else {
            hud.showToast("Click directly on a being to heal it.");
          }
          break;
        }
        case "rain": {
          const res = divineSummonRain(world, wx, wy, aweFx);
          if (res.ok) {
            sound.playWater();
            hud.showToast("A blessing of Rain falls upon the valley!");
          } else if (res.reason) {
            hud.showToast(res.reason);
          }
          break;
        }
        case "smite": {
          const res = divineSmite(world, wx, wy, aweFx);
          if (res.ok) {
            sound.playSpawn();
            if (res.banished > 0) {
              hud.showToast(`Lightning banished ${res.banished} Wild Stalker!`);
            }
          } else if (res.reason) {
            hud.showToast(res.reason);
          }
          break;
        }
      }
      for (const fx of aweFx) {
        particles.emitFromEvent(fx);
      }
    },
  });

  // Periodic automatic saving + save before page closes
  setInterval(() => {
    const saved = saveWorldToLocalStorage(world);
    if (saved) {
      const hhmm = new Date(saved.savedAtIso).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
      hud.setSaveStatus(`Auto-saved ${hhmm}`);
    }
  }, SIM_CONFIG.AUTOSAVE_INTERVAL_MS);

  window.addEventListener("beforeunload", () => {
    saveWorldToLocalStorage(world);
  });

  let lastFrameTime = performance.now();
  let hudRefreshTimer = 0;

  const loop = (now: number) => {
    const realDelta = Math.max(0, (now - lastFrameTime) / 1000);
    lastFrameTime = now;

    input.updateKeyboardPan(realDelta, world);

    clock.advance(realDelta, (fixedDt) => {
      const effects = stepWorld(world, fixedDt);
      for (const eff of effects) {
        particles.emitFromEvent(eff);
        if (eff.kind === "birth") sound.playBirth();
        else if (eff.kind === "learn") sound.playLearn();
        else if (eff.kind === "pickup") sound.playPickup();
        else if (eff.kind === "deposit") sound.playDeposit();
        else if (eff.kind === "hearth") sound.playHearthCreated();
      }
    });

    if (followingCreature && selectedCreatureId) {
      const target = world.creatures.find((c) => c.id === selectedCreatureId && c.alive);
      if (target) {
        camera.x += (target.x - camera.x) * Math.min(1, realDelta * 8);
        camera.y += (target.y - camera.y) * Math.min(1, realDelta * 8);
      } else {
        followingCreature = false;
      }
    }

    particles.update(
      realDelta,
      world.cols * world.tileSize,
      world.rows * world.tileSize,
    );

    renderer.render(world, camera, particles, {
      selectedCreatureId,
      selectedHearthId,
      hoveredCreatureId: input.hoveredCreatureId,
      activeTool,
      cursorWorld: input.cursorWorld,
      timeNowSec: now / 1000,
      showMemoryOverlay,
    });

    hudRefreshTimer += realDelta;
    if (hudRefreshTimer >= 0.2) {
      hudRefreshTimer = 0;
      hud.update(
        world,
        selectedCreatureId,
        selectedHearthId,
        followingCreature,
        showMemoryOverlay,
      );
    }

    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);
}

main();
