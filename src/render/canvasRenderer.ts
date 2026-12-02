import { getAffectState } from "../sim/affect.ts";
import { getLifeStage } from "../sim/behavior.ts";
import { SIM_CONFIG } from "../sim/config.ts";
import { getFertilityMultiplier } from "../sim/ecology.ts";
import { getHearthStatus, getPreferredHearthId } from "../sim/hearth.ts";
import {
  ensureSanctuary,
  getSanctuaryBonuses,
  getSanctuaryNextRequirement,
  getSanctuaryStageName,
} from "../sim/sanctuary.ts";
import { isShoreTile, isWaterTile } from "../sim/terrain.ts";
import { getCurrentSeason } from "../sim/weather.ts";
import {
  Creature,
  DivineTool,
  FoodItem,
  Hearth,
  MemoryCategory,
  Predator,
  Tree,
  WorldState,
} from "../sim/types.ts";
import { Camera } from "./camera.ts";
import { ParticleSystem } from "./particles.ts";

export interface RenderOptions {
  selectedCreatureId: string | null;
  selectedHearthId: string | null;
  hoveredCreatureId: string | null;
  activeTool: DivineTool;
  cursorWorld: { x: number; y: number } | null;
  timeNowSec: number;
  showMemoryOverlay: boolean;
}

/**
 * Pure presentation layer: renders the living world onto an HTML5 2D Canvas.
 */
export class CanvasRenderer {
  private terrainCanvas: HTMLCanvasElement;
  private terrainDirty = true;
  private shimmerTiles: Array<{ c: number; r: number }> = [];
  private ctx: CanvasRenderingContext2D | null;
  private viewW = 1;
  private viewH = 1;
  private dpr = 1;

  constructor(private canvas: HTMLCanvasElement) {
    this.terrainCanvas = document.createElement("canvas");
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.syncViewportSize();
    window.addEventListener("resize", () => this.syncViewportSize());
  }

  syncViewportSize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    this.viewW = Math.max(1, rect.width || window.innerWidth);
    this.viewH = Math.max(1, rect.height || window.innerHeight);
    const targetW = Math.max(1, Math.floor(this.viewW * this.dpr));
    const targetH = Math.max(1, Math.floor(this.viewH * this.dpr));
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  markTerrainDirty(): void {
    this.terrainDirty = true;
  }

  private ensureTerrainCache(world: WorldState): void {
    const w = world.cols * world.tileSize;
    const h = world.rows * world.tileSize;
    if (
      !this.terrainDirty &&
      this.terrainCanvas.width === w &&
      this.terrainCanvas.height === h
    ) {
      return;
    }

    this.terrainCanvas.width = w;
    this.terrainCanvas.height = h;
    const tctx = this.terrainCanvas.getContext("2d");
    if (!tctx) return;

    const ts = world.tileSize;
    // Base grass
    tctx.fillStyle = "#355e43";
    tctx.fillRect(0, 0, w, h);

    for (let r = 0; r < world.rows; r++) {
      for (let c = 0; c < world.cols; c++) {
        const idx = r * world.cols + c;
        const kind = world.tiles[idx];
        const x = c * ts;
        const y = r * ts;

        if (kind === "meadow") {
          tctx.fillStyle = "#416d4a";
          tctx.fillRect(x, y, ts + 0.5, ts + 0.5);
        } else if (kind === "grass") {
          // Subtle deterministic tile shading for organic texture
          const hash = ((c * 73856093) ^ (r * 19349663)) & 3;
          tctx.fillStyle =
            hash === 0 ? "#335b40" : hash === 1 ? "#386245" : "#355e43";
          tctx.fillRect(x, y, ts + 0.5, ts + 0.5);
        }

        // Tiny grass tufts on dry tiles
        if (kind !== "water") {
          const tuftSeed = ((c * 92821 + r * 68917) >>> 0) % 11;
          if (tuftSeed < 4) {
            tctx.fillStyle = "rgba(130, 185, 120, 0.17)";
            const gx = x + ((tuftSeed * 7 + 5) % (ts - 8));
            const gy = y + ((tuftSeed * 11 + 7) % (ts - 8));
            tctx.fillRect(gx, gy, 2, 4);
            tctx.fillRect(gx + 3, gy + 1, 2, 3);
          }
        }
      }
    }

    // Soft sandy/mossy shoreline rim on shore tiles
    for (let r = 0; r < world.rows; r++) {
      for (let c = 0; c < world.cols; c++) {
        if (!isShoreTile(world, c, r)) continue;
        const cx = (c + 0.5) * ts;
        const cy = (r + 0.5) * ts;
        tctx.fillStyle = "rgba(182, 174, 126, 0.22)";
        tctx.beginPath();
        tctx.arc(cx, cy, ts * 0.62, 0, Math.PI * 2);
        tctx.fill();
      }
    }

    // Water pass 1: shallow turquoise shoreline halo
    tctx.fillStyle = "#3f8ca3";
    for (let r = 0; r < world.rows; r++) {
      for (let c = 0; c < world.cols; c++) {
        if (!isWaterTile(world, c, r)) continue;
        const x = c * ts;
        const y = r * ts;
        tctx.beginPath();
        tctx.roundRect(x - 3, y - 3, ts + 6, ts + 6, 11);
        tctx.fill();
      }
    }

    // Water pass 2: continuous tranquil pond interior
    tctx.fillStyle = "#2c6d85";
    for (let r = 0; r < world.rows; r++) {
      for (let c = 0; c < world.cols; c++) {
        if (!isWaterTile(world, c, r)) continue;
        const x = c * ts;
        const y = r * ts;
        tctx.beginPath();
        tctx.roundRect(x + 2, y + 2, ts - 4, ts - 4, 7);
        tctx.fill();

        // Bridge interior seams seamlessly where adjacent tiles are also water
        if (c + 1 < world.cols && isWaterTile(world, c + 1, r)) {
          tctx.fillRect(x + ts - 6, y + 2, 12, ts - 4);
        }
        if (r + 1 < world.rows && isWaterTile(world, c, r + 1)) {
          tctx.fillRect(x + 2, y + ts - 6, ts - 4, 12);
        }
      }
    }

    // Gentle border frame
    tctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    tctx.lineWidth = 4;
    tctx.strokeRect(2, 2, w - 4, h - 4);

    // Precompute shimmer tile coordinates once whenever terrain changes
    this.shimmerTiles = [];
    for (let r = 0; r < world.rows; r++) {
      for (let c = 0; c < world.cols; c++) {
        if (isWaterTile(world, c, r) && ((c + r * 3) & 3) === 0) {
          this.shimmerTiles.push({ c, r });
        }
      }
    }

    this.terrainDirty = false;
  }

  render(
    world: WorldState,
    camera: Camera,
    particles: ParticleSystem,
    opts: RenderOptions,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const viewW = this.viewW;
    const viewH = this.viewH;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Deep tranquil void surrounding the world
    ctx.fillStyle = "#0e1713";
    ctx.fillRect(0, 0, viewW, viewH);

    // Camera transform
    ctx.translate(viewW * 0.5, viewH * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);

    this.ensureTerrainCache(world);
    ctx.drawImage(this.terrainCanvas, 0, 0);

    // Subtle ecological fertility + seasonal tint
    const worldW = world.cols * world.tileSize;
    const worldH = world.rows * world.tileSize;
    const fertility = getFertilityMultiplier(world);
    if (fertility < 0.95) {
      const leanStrength = Math.min(1, (0.95 - fertility) / 0.45);
      ctx.fillStyle = `rgba(145, 118, 62, ${leanStrength * 0.14})`;
      ctx.fillRect(0, 0, worldW, worldH);
    } else if (fertility > 1.05) {
      const lushStrength = Math.min(1, (fertility - 1.05) / 0.25);
      ctx.fillStyle = `rgba(92, 175, 108, ${lushStrength * 0.08})`;
      ctx.fillRect(0, 0, worldW, worldH);
    }

    const season = getCurrentSeason(world);
    if (season === "Summer") {
      ctx.fillStyle = "rgba(218, 178, 84, 0.06)";
      ctx.fillRect(0, 0, worldW, worldH);
    } else if (season === "Autumn") {
      ctx.fillStyle = "rgba(186, 112, 54, 0.10)";
      ctx.fillRect(0, 0, worldW, worldH);
    } else if (season === "Winter") {
      ctx.fillStyle = "rgba(165, 205, 232, 0.14)";
      ctx.fillRect(0, 0, worldW, worldH);
    }

    // Warm hearth shelter halo during Winter or ColdSnap
    if (season === "Winter" || world.weather?.kind === "ColdSnap") {
      for (const hearth of world.hearths) {
        if (getHearthStatus(world, hearth) === "Abandoned") continue;
        const grad = ctx.createRadialGradient(
          hearth.x,
          hearth.y,
          8,
          hearth.x,
          hearth.y,
          SIM_CONFIG.HEARTH_SHELTER_RADIUS,
        );
        grad.addColorStop(0, "rgba(255, 184, 92, 0.22)");
        grad.addColorStop(0.65, "rgba(255, 152, 68, 0.08)");
        grad.addColorStop(1, "rgba(255, 152, 68, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(hearth.x, hearth.y, SIM_CONFIG.HEARTH_SHELTER_RADIUS, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Subtle animated water shimmer
    this.renderWaterShimmer(ctx, world, opts.timeNowSec);

    // Hearths (natural gathering patches & visible berry piles)
    for (const hearth of world.hearths) {
      this.renderHearth(
        ctx,
        world,
        hearth,
        hearth.id === opts.selectedHearthId,
        opts.timeNowSec,
      );
    }

    // Food items
    for (const food of world.foods) {
      this.renderFood(ctx, food, opts.timeNowSec);
    }

    // Y-sorted trees and living creatures for natural depth
    type Drawable =
      | { kind: "tree"; y: number; tree: Tree }
      | { kind: "creature"; y: number; creature: Creature };

    const drawables: Drawable[] = [];
    for (const tree of world.trees) {
      drawables.push({ kind: "tree", y: tree.y, tree });
    }
    for (const creature of world.creatures) {
      if (creature.alive) {
        drawables.push({ kind: "creature", y: creature.y, creature });
      }
    }
    drawables.sort((a, b) => a.y - b.y);

    for (const item of drawables) {
      if (item.kind === "tree") {
        this.renderTree(ctx, item.tree, opts.timeNowSec);
      } else {
        this.renderCreature(
          ctx,
          item.creature,
          item.creature.id === opts.selectedCreatureId,
          item.creature.id === opts.hoveredCreatureId,
          opts.timeNowSec,
        );
      }
    }

    // Optional debug visualization of selected creature's spatial memories, social bonds & destination
    if (opts.showMemoryOverlay && opts.selectedCreatureId) {
      const selected = world.creatures.find(
        (c) => c.id === opts.selectedCreatureId && c.alive,
      );
      if (selected) {
        this.renderMemoryAndSocialOverlay(ctx, world, selected);
      }
    }

    // Great Sanctuary monument at the heart of the valley
    this.renderSanctuary(ctx, world, opts.timeNowSec);

    // Particles & ripples
    particles.render(ctx);

    // Wild Stalkers (predators) prowling the valley
    if (world.predators && world.predators.length > 0) {
      for (const pred of world.predators) {
        this.renderPredator(ctx, pred, opts.timeNowSec);
      }
    }

    // On-canvas creature emote bubbles for instant readability
    for (const c of world.creatures) {
      if (!c.alive) continue;
      this.renderCreatureEmote(ctx, c, opts.timeNowSec);
    }

    // Subtle Day/Night ambient tint + flickering Hearth campfire glow at dusk/night
    this.renderDayNightAndFirelight(ctx, world, worldW, worldH, opts.timeNowSec);

    // Divine tool cursor preview
    if (opts.cursorWorld && opts.activeTool !== "inspect") {
      this.renderToolPreview(ctx, opts.activeTool, opts.cursorWorld.x, opts.cursorWorld.y);
    }

    ctx.restore();

    // Screen-space weather atmosphere (rain streaks, snowflakes, dry haze)
    if (world.weather && world.weather.intensity > 0.05) {
      this.renderWeatherOverlay(ctx, world, viewW, viewH, opts.timeNowSec);
    }
  }

  private renderPredator(
    ctx: CanvasRenderingContext2D,
    p: Predator,
    timeSec: number,
  ): void {
    const pulse = Math.sin(timeSec * 6 + p.x * 0.05) * 1.4;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.facing);

    // Shadow aura
    ctx.fillStyle = "rgba(18, 8, 28, 0.36)";
    ctx.beginPath();
    ctx.ellipse(0, 4, 16, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    // Sleek dark-violet prowling body
    ctx.fillStyle = "#2b193d";
    ctx.beginPath();
    ctx.ellipse(0, 0, 13 + pulse * 0.3, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(198, 120, 255, 0.38)";
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Pointed ears
    ctx.fillStyle = "#3c2254";
    ctx.beginPath();
    ctx.moveTo(4, -5);
    ctx.lineTo(10, -10);
    ctx.lineTo(9, -3);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(4, 5);
    ctx.lineTo(10, 10);
    ctx.lineTo(9, 3);
    ctx.closePath();
    ctx.fill();

    // Glowing amber eyes
    ctx.fillStyle = p.state === "stalking" ? "#ff5a4f" : "#ffbe4f";
    ctx.beginPath();
    ctx.arc(8, -3, 1.9, 0, Math.PI * 2);
    ctx.arc(8, 3, 1.9, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private renderCreatureEmote(
    ctx: CanvasRenderingContext2D,
    c: Creature,
    timeSec: number,
  ): void {
    let icon: string | null = null;
    if (c.activity === "Fleeing danger") {
      icon = "⚠️";
    } else if (c.activity === "Bonding") {
      icon = "❤️";
    } else if (c.activity === "Resting" || c.activity === "Resting near companion") {
      icon = "💤";
    } else if (c.activity === "Sheltering") {
      icon = "⛺";
    } else if (c.activity === "Building sanctuary") {
      icon = "🔨";
    }
    if (!icon) return;

    const bob = Math.sin(timeSec * 3.5 + c.x * 0.1) * 2.2;
    ctx.save();
    ctx.font = "11px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.globalAlpha = 0.88;
    ctx.fillText(icon, c.x, c.y - 18 + bob);
    ctx.restore();
  }

  private renderDayNightAndFirelight(
    ctx: CanvasRenderingContext2D,
    world: WorldState,
    worldW: number,
    worldH: number,
    timeSec: number,
  ): void {
    // 0..1 day cycle: 0.0-0.55 bright day, 0.55-0.75 dusk, 0.75-0.90 night, 0.90-1.0 dawn
    const dayPhase = (world.simTimeSeconds % SIM_CONFIG.DAY_SECONDS) / SIM_CONFIG.DAY_SECONDS;
    let darkness = 0;
    if (dayPhase > 0.55 && dayPhase < 0.75) {
      darkness = ((dayPhase - 0.55) / 0.2) * 0.28;
    } else if (dayPhase >= 0.75 && dayPhase < 0.9) {
      darkness = 0.28;
    } else if (dayPhase >= 0.9) {
      darkness = ((1 - dayPhase) / 0.1) * 0.28;
    }

    if (darkness > 0.01) {
      ctx.save();
      ctx.fillStyle = `rgba(10, 16, 36, ${darkness.toFixed(3)})`;
      ctx.fillRect(0, 0, worldW, worldH);

      // Warm flickering campfire glow around every active Hearth at dusk/night
      const flicker = 0.92 + Math.sin(timeSec * 7.5) * 0.08;
      for (const h of world.hearths) {
        if (getHearthStatus(world, h) === "Abandoned") continue;
        const r = SIM_CONFIG.HEARTH_SHELTER_RADIUS * 1.45 * flicker;
        const grad = ctx.createRadialGradient(h.x, h.y, 4, h.x, h.y, r);
        grad.addColorStop(0, `rgba(255, 196, 102, ${(darkness * 1.35).toFixed(3)})`);
        grad.addColorStop(0.45, `rgba(255, 152, 68, ${(darkness * 0.65).toFixed(3)})`);
        grad.addColorStop(1, "rgba(255, 140, 60, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(h.x, h.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      // Sanctuary Beacon glow at night (Stage 1+)
      const sanc = ensureSanctuary(world);
      const sancBonuses = getSanctuaryBonuses(world);
      if (sancBonuses.sanctuaryProtectionRadius > 0) {
        const sr = sancBonuses.sanctuaryProtectionRadius * flicker;
        const sgrad = ctx.createRadialGradient(sanc.x, sanc.y, 8, sanc.x, sanc.y, sr);
        sgrad.addColorStop(0, `rgba(255, 224, 130, ${(darkness * 1.6).toFixed(3)})`);
        sgrad.addColorStop(0.5, `rgba(255, 190, 96, ${(darkness * 0.7).toFixed(3)})`);
        sgrad.addColorStop(1, "rgba(255, 180, 80, 0)");
        ctx.fillStyle = sgrad;
        ctx.beginPath();
        ctx.arc(sanc.x, sanc.y, sr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private renderSanctuary(
    ctx: CanvasRenderingContext2D,
    world: WorldState,
    timeSec: number,
  ): void {
    const s = ensureSanctuary(world);
    const pulse = 0.85 + Math.sin(timeSec * 2.2) * 0.15;

    ctx.save();
    ctx.translate(s.x, s.y);

    // Base stone ring (all stages)
    ctx.fillStyle = "rgba(18, 28, 22, 0.35)";
    ctx.beginPath();
    ctx.ellipse(0, 6, 26, 15, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = s.stage >= 2 ? "rgba(246, 214, 120, 0.55)" : "rgba(180, 195, 182, 0.45)";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(0, 2, 22, 12, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Stage 1+: Stacked Stone Cairn
    if (s.stage >= 1) {
      ctx.fillStyle = "#8a9891";
      ctx.beginPath();
      ctx.ellipse(0, 2, 15, 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#a6b5ad";
      ctx.beginPath();
      ctx.ellipse(0, -4, 11, 7, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Stage 2+: Glowing Shrine pillars & golden core
    if (s.stage >= 2) {
      ctx.fillStyle = "#c8d4cc";
      ctx.fillRect(-13, -18, 5, 18);
      ctx.fillRect(8, -18, 5, 18);
      ctx.fillStyle = `rgba(248, 218, 120, ${0.75 * pulse})`;
      ctx.beginPath();
      ctx.arc(0, -10, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Stage 3+: Tall Valley Beacon Spire
    if (s.stage >= 3) {
      ctx.fillStyle = "#dce6de";
      ctx.beginPath();
      ctx.moveTo(-8, -12);
      ctx.lineTo(0, -34);
      ctx.lineTo(8, -12);
      ctx.closePath();
      ctx.fill();

      const orbGrad = ctx.createRadialGradient(0, -34, 1, 0, -34, 12 * pulse);
      orbGrad.addColorStop(0, "#fffbe0");
      orbGrad.addColorStop(0.5, "rgba(248, 212, 108, 0.85)");
      orbGrad.addColorStop(1, "rgba(248, 212, 108, 0)");
      ctx.fillStyle = orbGrad;
      ctx.beginPath();
      ctx.arc(0, -34, 12 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }

    // Stage 4: Great Sanctuary pulsing golden rings
    if (s.stage >= 4) {
      ctx.strokeStyle = `rgba(255, 226, 130, ${0.5 * pulse})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 2, 34 * pulse, 19 * pulse, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Subtle progress bar under Sanctuary while building (Stages 0..3)
    if (s.stage < 4) {
      const req = getSanctuaryNextRequirement(s.stage);
      const prevReq = s.stage === 0 ? 0 : getSanctuaryNextRequirement(s.stage - 1);
      const frac = Math.min(1, Math.max(0, (s.progress - prevReq) / Math.max(1, req - prevReq)));
      ctx.fillStyle = "rgba(12, 20, 16, 0.72)";
      ctx.fillRect(-20, 18, 40, 4);
      ctx.fillStyle = "#e6c677";
      ctx.fillRect(-20, 18, Math.round(40 * frac), 4);
    }

    // Subtle stage label
    ctx.font = "600 9px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(236, 242, 236, 0.75)";
    ctx.fillText(getSanctuaryStageName(s.stage), 0, 31);

    ctx.restore();
  }

  private renderWeatherOverlay(
    ctx: CanvasRenderingContext2D,
    world: WorldState,
    viewW: number,
    viewH: number,
    timeNowSec: number,
  ): void {
    const weather = world.weather;
    if (!weather) return;
    const alpha = Math.min(1, weather.intensity);

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    if (weather.kind === "Rain") {
      ctx.fillStyle = `rgba(38, 68, 92, ${0.12 * alpha})`;
      ctx.fillRect(0, 0, viewW, viewH);
      ctx.strokeStyle = `rgba(182, 222, 248, ${0.32 * alpha})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      const dropCount = 90;
      for (let i = 0; i < dropCount; i++) {
        const seedX = ((i * 197.3) % 1) * viewW;
        const speed = 340 + (i % 5) * 35;
        const x = (seedX - timeNowSec * 65 + viewW * 4) % viewW;
        const y = ((i * 83.7 + timeNowSec * speed) % (viewH + 30)) - 15;
        ctx.moveTo(x, y);
        ctx.lineTo(x - 4, y + 14);
      }
      ctx.stroke();
    } else if (weather.kind === "ColdSnap") {
      ctx.fillStyle = `rgba(175, 215, 245, ${0.1 * alpha})`;
      ctx.fillRect(0, 0, viewW, viewH);
      ctx.fillStyle = `rgba(236, 246, 255, ${0.62 * alpha})`;
      const flakeCount = 70;
      for (let i = 0; i < flakeCount; i++) {
        const sway = Math.sin(timeNowSec * 1.4 + i) * 18;
        const x = (((i * 151.7) % 1) * viewW + sway + viewW) % viewW;
        const speed = 34 + (i % 4) * 11;
        const y = ((i * 97.3 + timeNowSec * speed) % (viewH + 16)) - 8;
        const r = 1.2 + (i % 3) * 0.6;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (weather.kind === "DrySpell") {
      ctx.fillStyle = `rgba(228, 172, 78, ${0.08 * alpha})`;
      ctx.fillRect(0, 0, viewW, viewH);
    }

    ctx.restore();
  }

  private renderWaterShimmer(
    ctx: CanvasRenderingContext2D,
    world: WorldState,
    timeSec: number,
  ): void {
    if (this.shimmerTiles.length === 0) return;
    const ts = world.tileSize;
    ctx.strokeStyle = "rgba(180, 232, 248, 0.16)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (const { c, r } of this.shimmerTiles) {
      const wx = (c + 0.5) * ts + Math.sin(timeSec * 1.1 + c + r) * 3;
      const wy = (r + 0.5) * ts + Math.cos(timeSec * 0.9 + c) * 2;
      ctx.moveTo(wx - 6, wy);
      ctx.quadraticCurveTo(wx, wy - 2.2, wx + 6, wy);
    }
    ctx.stroke();
  }

  private renderFood(
    ctx: CanvasRenderingContext2D,
    food: FoodItem,
    timeSec: number,
  ): void {
    const bob = Math.sin(timeSec * 2.2 + food.x * 0.1) * 0.8;
    ctx.save();
    ctx.translate(food.x, food.y + bob);

    if (food.source === "divine") {
      // Soft golden halo for divinely placed food
      ctx.fillStyle = "rgba(246, 214, 120, 0.24)";
      ctx.beginPath();
      ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Little leaf underneath
    ctx.fillStyle = "#5aa469";
    ctx.beginPath();
    ctx.ellipse(-2.5, 2, 4.5, 2.5, -0.4, 0, Math.PI * 2);
    ctx.fill();

    // Cluster of 3 small berries
    const berryColor = `hsl(${food.hue}, 78%, 58%)`;
    const highlightColor = `hsl(${food.hue}, 90%, 78%)`;
    const offsets = [
      { x: -2.2, y: 0.5, r: 3.1 },
      { x: 2.3, y: 0.8, r: 2.9 },
      { x: 0.1, y: -2.2, r: 3.2 },
    ];
    for (const b of offsets) {
      ctx.fillStyle = berryColor;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = highlightColor;
      ctx.beginPath();
      ctx.arc(b.x - 0.9, b.y - 0.9, b.r * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private renderTree(
    ctx: CanvasRenderingContext2D,
    tree: Tree,
    timeSec: number,
  ): void {
    const sway = Math.sin(timeSec * 1.3 + tree.x * 0.05) * 1.6;
    ctx.save();
    ctx.translate(tree.x, tree.y);
    ctx.scale(tree.scale, tree.scale);

    // Soft ground shadow
    ctx.fillStyle = "rgba(10, 22, 15, 0.25)";
    ctx.beginPath();
    ctx.ellipse(4, 6, 17, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    // Trunk
    ctx.fillStyle = "#6e4e3a";
    ctx.beginPath();
    ctx.roundRect(-3.5, -10, 7, 15, 2.5);
    ctx.fill();

    // Layered organic canopy
    const baseHue = 132 + tree.hueShift;
    ctx.fillStyle = `hsl(${baseHue}, 38%, 27%)`;
    ctx.beginPath();
    ctx.arc(sway * 0.5 - 6, -15, 13, 0, Math.PI * 2);
    ctx.arc(sway * 0.5 + 7, -14, 12, 0, Math.PI * 2);
    ctx.arc(sway * 0.6, -21, 14, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = `hsl(${baseHue + 6}, 45%, 36%)`;
    ctx.beginPath();
    ctx.arc(sway * 0.8 - 3, -20, 11, 0, Math.PI * 2);
    ctx.arc(sway * 0.8 + 5, -18, 9.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = `hsl(${baseHue + 10}, 52%, 44%)`;
    ctx.beginPath();
    ctx.arc(sway - 1, -23, 7.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private renderCreature(
    ctx: CanvasRenderingContext2D,
    c: Creature,
    isSelected: boolean,
    isHovered: boolean,
    timeSec: number,
  ): void {
    const stage = getLifeStage(c);
    const stageScale = stage === "Young" ? 0.72 : stage === "Elder" ? 0.96 : 1.0;
    const radius = 10 * c.traits.sizeGene * stageScale;
    const affectState = getAffectState(c.affect);

    // Deterministic per-creature phase so creatures don't breathe/blink in lockstep
    const phase = (c.traits.hue * 0.13 + c.birthTimeSeconds * 0.7) % 10;
    const isMoving = Math.hypot(c.vx, c.vy) > 2;
    const bob = isMoving
      ? Math.abs(Math.sin(timeSec * 8 + phase)) * 2.2
      : Math.sin(timeSec * 2.2 + phase) * 0.65;

    const breath = Math.sin(timeSec * 2.5 + phase) * 0.04;
    const jitterX =
      affectState === "Distressed" && !isMoving
        ? Math.sin(timeSec * 22 + phase) * 0.6
        : 0;

    ctx.save();
    ctx.translate(c.x + jitterX, c.y);

    // Selection or hover halo
    if (isSelected || isHovered) {
      ctx.strokeStyle = isSelected
        ? "rgba(246, 222, 136, 0.92)"
        : "rgba(255, 255, 255, 0.45)";
      ctx.lineWidth = isSelected ? 2.2 : 1.4;
      ctx.beginPath();
      ctx.ellipse(0, 2, radius + 6, radius + 4, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Divine healing glow
    if (c.blessedGlowTimer > 0) {
      const alpha = Math.min(0.65, c.blessedGlowTimer * 0.35);
      ctx.fillStyle = `rgba(255, 228, 132, ${alpha})`;
      ctx.beginPath();
      ctx.arc(0, -bob, radius + 8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Visible shoreline ripple while drinking
    if (c.activity === "Drinking") {
      const rippleR = radius * 0.6 + ((timeSec * 14) % 9);
      const rippleAlpha = Math.max(0, 0.55 - ((timeSec * 14) % 9) / 16);
      ctx.strokeStyle = `rgba(140, 220, 250, ${rippleAlpha})`;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(Math.cos(c.facing) * (radius + 4), Math.sin(c.facing) * (radius + 4), rippleR * 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Soft shadow
    ctx.fillStyle = "rgba(8, 18, 12, 0.28)";
    ctx.beginPath();
    ctx.ellipse(0, radius * 0.65, radius * 0.9, radius * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();

    // Posture & breathing transform
    const eatDip =
      c.activity === "Eating" ? Math.abs(Math.sin(timeSec * 10)) * 1.8 : 0;
    const restDrop = c.activity === "Resting" ? 2.0 : 0;
    ctx.translate(0, -bob + eatDip + restDrop);

    const postureY =
      c.activity === "Resting"
        ? 0.86
        : affectState === "Distressed"
        ? 0.92
        : 1 - breath;
    const postureX =
      c.activity === "Resting" ? 1.08 : 1 + breath;
    ctx.scale(postureX, postureY);

    const lightness =
      affectState === "Distressed"
        ? 48
        : stage === "Young"
        ? 68
        : stage === "Elder"
        ? 54
        : 60;
    const sat =
      stage === "Elder"
        ? Math.max(25, c.traits.saturation - 18)
        : affectState === "Distressed"
        ? Math.max(22, c.traits.saturation - 14)
        : c.traits.saturation;
    const bodyColor = `hsl(${c.traits.hue}, ${sat}%, ${lightness}%)`;
    const bellyColor = `hsl(${c.traits.hue}, ${Math.min(90, sat + 8)}%, ${Math.min(88, lightness + 18)}%)`;

    // Tiny ear/antenna nubs (droop slightly when distressed)
    const earOffsetAngle = affectState === "Distressed" ? 0.52 : 0.72;
    const lookX = Math.cos(c.facing);
    const lookY = Math.sin(c.facing);
    const perpX = -lookY;
    const perpY = lookX;

    ctx.fillStyle = bodyColor;
    for (const side of [-1, 1]) {
      const ex = (perpX * side * 0.65 - lookX * 0.35) * radius * earOffsetAngle * 1.4;
      const ey = (perpY * side * 0.65 - lookY * 0.35) * radius * earOffsetAngle * 1.4 - radius * 0.35;
      ctx.beginPath();
      ctx.arc(ex, ey, radius * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft rounded body
    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    ctx.ellipse(0, 0, radius, radius * 0.92, 0, 0, Math.PI * 2);
    ctx.fill();

    // Gentle highlight
    ctx.fillStyle = bellyColor;
    ctx.beginPath();
    ctx.ellipse(-radius * 0.16, -radius * 0.22, radius * 0.46, radius * 0.34, -0.3, 0, Math.PI * 2);
    ctx.fill();

    // Expressive eyes (with subtle periodic blinking when awake)
    const eyeCenterX = lookX * radius * 0.36;
    const eyeCenterY = lookY * radius * 0.3 - radius * 0.08;
    const eyeSpread = radius * 0.32;
    const isBlinking = ((timeSec + phase * 1.7) % 4.6) < 0.14;

    if (c.activity === "Resting" || isBlinking) {
      ctx.strokeStyle = "#1f2a22";
      ctx.lineWidth = 1.4;
      for (const side of [-1, 1]) {
        const ex = eyeCenterX + perpX * side * eyeSpread;
        const ey = eyeCenterY + perpY * side * eyeSpread;
        ctx.beginPath();
        ctx.moveTo(ex - 2, ey);
        ctx.lineTo(ex + 2, ey);
        ctx.stroke();
      }
      if (c.activity === "Resting") {
        ctx.fillStyle = "rgba(240, 245, 255, 0.72)";
        ctx.font = "9px sans-serif";
        ctx.fillText("z", radius * 0.7, -radius * 0.9 - Math.sin(timeSec * 2) * 2);
      }
    } else {
      for (const side of [-1, 1]) {
        const ex = eyeCenterX + perpX * side * eyeSpread;
        const ey = eyeCenterY + perpY * side * eyeSpread;
        ctx.fillStyle = "#16201a";
        ctx.beginPath();
        ctx.arc(ex, ey, Math.max(1.5, radius * 0.16), 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "rgba(255,255,255,0.85)";
        ctx.beginPath();
        ctx.arc(ex - 0.5, ey - 0.6, Math.max(0.6, radius * 0.06), 0, Math.PI * 2);
        ctx.fill();

        // Subtle concerned brow when uneasy or distressed
        if (affectState === "Distressed" || affectState === "Uneasy") {
          ctx.strokeStyle = "#1a241d";
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(ex - 2, ey - 3.2 - side * 0.6);
          ctx.lineTo(ex + 2, ey - 3.2 + side * 0.6);
          ctx.stroke();
        }
      }
    }

    // Subtle eating crumbs
    if (c.activity === "Eating") {
      ctx.fillStyle = "rgba(245, 190, 95, 0.85)";
      const crumbX = lookX * (radius + 3) + Math.sin(timeSec * 14) * 2;
      const crumbY = lookY * (radius + 3) + Math.cos(timeSec * 12) * 1.5;
      ctx.beginPath();
      ctx.arc(crumbX, crumbY, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Visible carried berry held in front of the creature
    if (c.carriedFood) {
      const carryX = lookX * (radius + 3.8);
      const carryY = lookY * (radius + 3.2) + 0.5;
      if (c.carriedFood.source === "divine") {
        ctx.fillStyle = "rgba(246, 214, 120, 0.32)";
        ctx.beginPath();
        ctx.arc(carryX, carryY, 6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = `hsl(${c.carriedFood.hue}, 82%, 58%)`;
      ctx.beginPath();
      ctx.arc(carryX, carryY, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `hsl(${c.carriedFood.hue}, 92%, 78%)`;
      ctx.beginPath();
      ctx.arc(carryX - 0.9, carryY - 0.9, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle activity cue above head
    if (c.activity === "Drinking") {
      ctx.fillStyle = "rgba(125, 210, 245, 0.9)";
      ctx.beginPath();
      ctx.arc(0, -radius - 5, 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (c.activity === "Seeking companion" || c.activity === "Bonding") {
      ctx.fillStyle = "rgba(245, 165, 185, 0.9)";
      ctx.beginPath();
      ctx.arc(0, -radius - 6, 2.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (c.activity === "Accompanying caregiver" || c.activity === "Waiting for offspring") {
      ctx.fillStyle = "rgba(170, 232, 182, 0.85)";
      ctx.beginPath();
      ctx.arc(0, -radius - 6, 2.1, 0, Math.PI * 2);
      ctx.fill();
    } else if (affectState === "Distressed") {
      ctx.fillStyle = "rgba(235, 120, 120, 0.82)";
      ctx.beginPath();
      ctx.arc(0, -radius - 6, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Nameplate when selected or hovered
    if (isSelected || isHovered) {
      ctx.scale(1 / postureX, 1 / postureY);
      ctx.font = "600 10.5px Inter, Segoe UI, sans-serif";
      const label = c.name;
      const textW = ctx.measureText(label).width;
      const pillW = textW + 10;
      ctx.fillStyle = "rgba(14, 22, 18, 0.82)";
      ctx.beginPath();
      ctx.roundRect(-pillW * 0.5, -radius - 23, pillW, 15, 6);
      ctx.fill();
      ctx.fillStyle = "#f2f6f2";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 0, -radius - 15.5);
    }

    ctx.restore();
  }

  private renderHearth(
    ctx: CanvasRenderingContext2D,
    world: WorldState,
    hearth: Hearth,
    isSelected: boolean,
    timeSec: number,
  ): void {
    const status = getHearthStatus(world, hearth);
    const abandoned = status === "Abandoned";
    const count = hearth.storedFood.length;
    const tier =
      hearth.totalDeposited >= 15 ? 3 : hearth.totalDeposited >= 5 ? 2 : 1;

    ctx.save();
    ctx.translate(hearth.x, hearth.y);

    // Warm subtle ambient glow for active/stocked hearths
    if (!abandoned) {
      const pulse = 0.85 + Math.sin(timeSec * 1.8 + hearth.x * 0.05) * 0.15;
      const glowRadius = tier === 3 ? 38 : tier === 2 ? 32 : 26;
      const glowAlpha = (count > 0 ? 0.18 : 0.08) * pulse;
      ctx.fillStyle = `rgba(240, 198, 108, ${glowAlpha})`;
      ctx.beginPath();
      ctx.ellipse(0, 2, glowRadius, glowRadius * 0.76, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Worn-earth & leaf-lined natural clearing
    ctx.fillStyle = abandoned
      ? "rgba(105, 108, 86, 0.28)"
      : tier >= 2
      ? "rgba(154, 132, 88, 0.56)"
      : "rgba(138, 122, 86, 0.45)";
    ctx.beginPath();
    ctx.ellipse(0, 2, 26, 19.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Organic pebble/leaf rim for Woven Nest (tier 2) and Thriving Hearth (tier 3)
    if (tier >= 2 && !abandoned) {
      const stones = tier === 3 ? 10 : 6;
      ctx.fillStyle = tier === 3 ? "rgba(218, 206, 174, 0.65)" : "rgba(182, 176, 152, 0.5)";
      for (let i = 0; i < stones; i++) {
        const a = (i / stones) * Math.PI * 2 + 0.2;
        const sx = Math.cos(a) * 23;
        const sy = Math.sin(a) * 17 + 2;
        ctx.beginPath();
        ctx.arc(sx, sy, tier === 3 ? 2.6 : 2.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Inner soft resting ring
    ctx.strokeStyle = isSelected
      ? "rgba(255, 232, 148, 0.96)"
      : abandoned
      ? "rgba(155, 165, 145, 0.28)"
      : "rgba(232, 206, 134, 0.62)";
    ctx.lineWidth = isSelected ? 2.4 : 1.5;
    ctx.setLineDash(abandoned ? [3, 4] : []);
    ctx.beginPath();
    ctx.ellipse(0, 2, 21, 15.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Visible berry pile reflecting actual storedFood inventory (up to 36 berries in a dense spiral)
    for (let i = 0; i < count; i++) {
      const berry = hearth.storedFood[i];
      const angle = i * 2.39996;
      const r = Math.min(16.5, Math.sqrt(i + 0.35) * 2.85);
      const bx = Math.cos(angle) * r;
      const by = Math.sin(angle) * r * 0.72 + 1;

      ctx.fillStyle = `hsl(${berry.hue}, 82%, 58%)`;
      ctx.beginPath();
      ctx.arc(bx, by, 2.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = `hsl(${berry.hue}, 92%, 80%)`;
      ctx.beginPath();
      ctx.arc(bx - 0.7, by - 0.7, 0.85, 0, Math.PI * 2);
      ctx.fill();
    }

    // Always-visible compact Hearth Pill for active/quiet hearths (or when selected)
    if (!abandoned || isSelected) {
      ctx.font = "600 9.5px Inter, Segoe UI, sans-serif";
      const label = `${hearth.name} · ${count}/${SIM_CONFIG.HEARTH_CAPACITY}`;
      const textW = ctx.measureText(label).width;
      const pillW = textW + 12;
      ctx.fillStyle = isSelected
        ? "rgba(24, 34, 26, 0.94)"
        : "rgba(14, 22, 18, 0.78)";
      ctx.strokeStyle = isSelected
        ? "rgba(246, 222, 136, 0.85)"
        : "rgba(230, 198, 119, 0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(-pillW * 0.5, -31, pillW, 16, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = count > 0 ? "#fcebc0" : "#b8c7bc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 0, -23);
    }

    ctx.restore();
  }

  private renderMemoryAndSocialOverlay(
    ctx: CanvasRenderingContext2D,
    world: WorldState,
    creature: Creature,
  ): void {
    const colorMap: Record<MemoryCategory, string> = {
      food: "#f0b35d",
      water: "#6ec4eb",
      restorative: "#84d998",
      distress: "#e07676",
    };

    ctx.save();

    // 1. Spatial memories (solid ring = personally verified, dashed = observed unverified)
    for (const mem of creature.memories) {
      const color = colorMap[mem.category];
      const alpha = Math.max(
        0.24,
        Math.min(0.92, mem.strength * (0.4 + 0.6 * mem.reliability)),
      );
      const isActiveTarget = creature.targetMemoryId === mem.id;

      ctx.globalAlpha = alpha * (isActiveTarget ? 0.9 : 0.42);
      ctx.strokeStyle = color;
      ctx.lineWidth = isActiveTarget ? 2 : 1.1;
      ctx.setLineDash(isActiveTarget ? [5, 4] : [2, 4]);
      ctx.beginPath();
      ctx.moveTo(creature.x, creature.y);
      ctx.lineTo(mem.x, mem.y);
      ctx.stroke();

      ctx.setLineDash(mem.personallyVerified ? [] : [3, 3]);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(mem.x, mem.y, 4 + mem.strength * 4, 0, Math.PI * 2);
      ctx.stroke();

      const sourceTag =
        mem.origin === "observed"
          ? ` ← ${world.lineage[mem.learnedFromId ?? ""]?.name ?? "other"}`
          : "";
      ctx.setLineDash([]);
      ctx.font = "600 9.5px Inter, Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        `${mem.category} (${Math.round(mem.reliability * 100)}%)${sourceTag}`,
        mem.x,
        mem.y - 10,
      );
    }

    // 2. Social bonds & caregiver proximity ring
    for (const bond of creature.socialBonds) {
      if (bond.familiarity < 20 && bond.attachment < 25) continue;
      const other = world.creatures.find(
        (c) => c.alive && c.id === bond.targetId,
      );
      if (!other) continue;

      const isCaregiver = creature.primaryCaregiverId === other.id;
      const isStrong = bond.attachment >= 50;
      ctx.globalAlpha = isCaregiver ? 0.78 : isStrong ? 0.6 : 0.35;
      ctx.strokeStyle = isCaregiver
        ? "#a5e8b7"
        : isStrong
        ? "#78cde8"
        : "rgba(220, 232, 224, 0.7)";
      ctx.lineWidth = isCaregiver ? 1.8 : 1.2;
      ctx.setLineDash(isCaregiver ? [6, 3] : [2, 3]);
      ctx.beginPath();
      ctx.moveTo(creature.x, creature.y);
      ctx.lineTo(other.x, other.y);
      ctx.stroke();

      if (isCaregiver) {
        ctx.globalAlpha = 0.22;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(other.x, other.y, SIM_CONFIG.CAREGIVER_PREF_MAX_DIST, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // 3. Hearths & preferred hearth tether
    const prefHearthId = getPreferredHearthId(creature);
    for (const h of world.hearths) {
      const isPref = h.id === prefHearthId;
      ctx.globalAlpha = isPref ? 0.85 : 0.45;
      ctx.strokeStyle = isPref ? "#f5d782" : "#b8cca8";
      ctx.lineWidth = isPref ? 1.8 : 1.1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(h.x, h.y, SIM_CONFIG.HEARTH_RADIUS, 0, Math.PI * 2);
      ctx.stroke();

      if (isPref) {
        ctx.beginPath();
        ctx.moveTo(creature.x, creature.y);
        ctx.lineTo(h.x, h.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = "#f5d782";
      ctx.font = "600 9.5px Inter, Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        `${h.name} (${h.storedFood.length}/${SIM_CONFIG.HEARTH_CAPACITY})`,
        h.x,
        h.y - SIM_CONFIG.HEARTH_RADIUS - 4,
      );
    }

    // 4. Current active movement destination
    if (creature.targetX !== null && creature.targetY !== null) {
      ctx.globalAlpha = 0.65;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(creature.x, creature.y);
      ctx.lineTo(creature.targetX, creature.targetY);
      ctx.stroke();
    }
    ctx.restore();
  }

  private renderToolPreview(
    ctx: CanvasRenderingContext2D,
    tool: Exclude<DivineTool, "inspect">,
    x: number,
    y: number,
  ): void {
    const colorMap: Record<Exclude<DivineTool, "inspect">, string> = {
      food: "rgba(235, 200, 110, 0.75)",
      tree: "rgba(120, 210, 135, 0.75)",
      water: "rgba(105, 195, 235, 0.8)",
      spawn: "rgba(246, 224, 150, 0.85)",
      heal: "rgba(255, 225, 120, 0.85)",
      rain: "rgba(120, 200, 248, 0.85)",
      smite: "rgba(255, 238, 120, 0.95)",
    };
    const radius =
      tool === "smite"
        ? 95
        : tool === "rain"
          ? 70
          : tool === "water"
            ? 36
            : tool === "heal"
              ? 26
              : 16;
    ctx.save();
    ctx.strokeStyle = colorMap[tool];
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}
