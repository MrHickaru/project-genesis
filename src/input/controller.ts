import { Camera } from "../render/camera.ts";
import { findHearthNear } from "../sim/hearth.ts";
import { DivineTool, WorldState } from "../sim/types.ts";
import { findCreatureNear } from "../sim/world.ts";

export interface InputCallbacks {
  getWorld: () => WorldState;
  getTool: () => DivineTool;
  setTool: (tool: DivineTool) => void;
  onSelectCreature: (creatureId: string | null) => void;
  onSelectHearth: (hearthId: string | null) => void;
  onApplyTool: (tool: DivineTool, worldX: number, worldY: number) => void;
  onTogglePause: () => void;
  onStopFollow: () => void;
}

export class InputController {
  cursorWorld: { x: number; y: number } | null = null;
  hoveredCreatureId: string | null = null;

  private isPanning = false;
  private isPainting = false;
  private lastPaintPos: { x: number; y: number } | null = null;
  private lastScreenX = 0;
  private lastScreenY = 0;
  private dragDistance = 0;
  private keysHeld = new Set<string>();

  constructor(
    private canvas: HTMLCanvasElement,
    private camera: Camera,
    private cb: InputCallbacks,
  ) {
    this.bindEvents();
  }

  private getViewSize(): { w: number; h: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { w: rect.width, h: rect.height };
  }

  private bindEvents(): void {
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    this.canvas.addEventListener("pointerdown", (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      this.lastScreenX = sx;
      this.lastScreenY = sy;
      this.dragDistance = 0;

      const tool = this.cb.getTool();
      const panButton = e.button === 1 || e.button === 2 || tool === "inspect";

      if (panButton) {
        this.isPanning = true;
        this.canvas.classList.add("dragging");
      } else if (e.button === 0) {
        const { w, h } = this.getViewSize();
        const worldPos = this.camera.screenToWorld(sx, sy, w, h);
        this.cb.onApplyTool(tool, worldPos.x, worldPos.y);
        if (tool === "water" || tool === "food") {
          this.isPainting = true;
          this.lastPaintPos = worldPos;
        }
      }
    });

    this.canvas.addEventListener("pointermove", (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const { w, h } = this.getViewSize();
      const world = this.cb.getWorld();
      const worldW = world.cols * world.tileSize;
      const worldH = world.rows * world.tileSize;

      const worldPos = this.camera.screenToWorld(sx, sy, w, h);
      this.cursorWorld = worldPos;

      const hovered = findCreatureNear(world, worldPos.x, worldPos.y, 18);
      this.hoveredCreatureId = hovered ? hovered.id : null;

      if (this.isPanning) {
        const dx = sx - this.lastScreenX;
        const dy = sy - this.lastScreenY;
        this.dragDistance += Math.hypot(dx, dy);
        if (this.dragDistance > 4) {
          this.cb.onStopFollow();
        }
        this.camera.panByScreenDelta(dx, dy, worldW, worldH);
        this.lastScreenX = sx;
        this.lastScreenY = sy;
      } else if (this.isPainting && this.lastPaintPos) {
        const tool = this.cb.getTool();
        const spacing = tool === "water" ? 20 : 28;
        if (
          Math.hypot(
            worldPos.x - this.lastPaintPos.x,
            worldPos.y - this.lastPaintPos.y,
          ) >= spacing
        ) {
          this.cb.onApplyTool(tool, worldPos.x, worldPos.y);
          this.lastPaintPos = worldPos;
        }
      }
    });

    this.canvas.addEventListener("pointerup", (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (this.isPanning && this.dragDistance < 6 && e.button === 0) {
        const { w, h } = this.getViewSize();
        const worldPos = this.camera.screenToWorld(sx, sy, w, h);
        const world = this.cb.getWorld();
        const picked = findCreatureNear(world, worldPos.x, worldPos.y, 20);
        if (picked) {
          this.cb.onSelectHearth(null);
          this.cb.onSelectCreature(picked.id);
        } else {
          const hearth = findHearthNear(world, worldPos.x, worldPos.y, 28);
          if (hearth) {
            this.cb.onSelectCreature(null);
            this.cb.onSelectHearth(hearth.id);
          } else {
            this.cb.onSelectCreature(null);
            this.cb.onSelectHearth(null);
          }
        }
      }

      this.isPanning = false;
      this.isPainting = false;
      this.lastPaintPos = null;
      this.canvas.classList.remove("dragging");
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
    });

    this.canvas.addEventListener("pointerleave", () => {
      this.cursorWorld = null;
      this.hoveredCreatureId = null;
    });

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const { w, h } = this.getViewSize();
        const world = this.cb.getWorld();
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.camera.zoomAtScreenPoint(
          factor,
          sx,
          sy,
          w,
          h,
          world.cols * world.tileSize,
          world.rows * world.tileSize,
        );
      },
      { passive: false },
    );

    window.addEventListener("keydown", (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const key = e.key.toLowerCase();
      this.keysHeld.add(key);

      if (key === " ") {
        e.preventDefault();
        this.cb.onTogglePause();
      } else if (key === "1") {
        this.cb.setTool("inspect");
      } else if (key === "2") {
        this.cb.setTool("food");
      } else if (key === "3") {
        this.cb.setTool("tree");
      } else if (key === "4") {
        this.cb.setTool("water");
      } else if (key === "5") {
        this.cb.setTool("spawn");
      } else if (key === "6") {
        this.cb.setTool("heal");
      } else if (key === "7") {
        this.cb.setTool("rain");
      } else if (key === "8") {
        this.cb.setTool("smite");
      } else if (key === "escape") {
        this.cb.setTool("inspect");
        this.cb.onSelectCreature(null);
      }
    });

    window.addEventListener("keyup", (e) => {
      this.keysHeld.delete(e.key.toLowerCase());
    });
  }

  updateKeyboardPan(dt: number, world: WorldState): void {
    let dx = 0;
    let dy = 0;
    if (this.keysHeld.has("w") || this.keysHeld.has("arrowup")) dy += 1;
    if (this.keysHeld.has("s") || this.keysHeld.has("arrowdown")) dy -= 1;
    if (this.keysHeld.has("a") || this.keysHeld.has("arrowleft")) dx += 1;
    if (this.keysHeld.has("d") || this.keysHeld.has("arrowright")) dx -= 1;

    if (dx !== 0 || dy !== 0) {
      this.cb.onStopFollow();
      const speed = 360 * dt;
      this.camera.panByScreenDelta(
        dx * speed,
        dy * speed,
        world.cols * world.tileSize,
        world.rows * world.tileSize,
      );
    }
  }
}
