import { clamp } from "../sim/prng.ts";

export class Camera {
  x = 700;
  y = 450;
  zoom = 1;
  readonly minZoom = 0.48;
  readonly maxZoom = 2.6;

  centerOnWorld(worldWidth: number, worldHeight: number, viewW: number, viewH: number): void {
    this.x = worldWidth * 0.5;
    this.y = worldHeight * 0.5;
    const fitX = (viewW * 0.9) / worldWidth;
    const fitY = (viewH * 0.85) / worldHeight;
    this.zoom = clamp(Math.min(fitX, fitY, 1.15), 0.6, 1.35);
  }

  panByScreenDelta(dx: number, dy: number, worldWidth: number, worldHeight: number): void {
    this.x = clamp(this.x - dx / this.zoom, 0, worldWidth);
    this.y = clamp(this.y - dy / this.zoom, 0, worldHeight);
  }

  zoomAtScreenPoint(
    factor: number,
    screenX: number,
    screenY: number,
    viewW: number,
    viewH: number,
    worldWidth: number,
    worldHeight: number,
  ): void {
    const before = this.screenToWorld(screenX, screenY, viewW, viewH);
    this.zoom = clamp(this.zoom * factor, this.minZoom, this.maxZoom);
    const after = this.screenToWorld(screenX, screenY, viewW, viewH);
    this.x = clamp(this.x + (before.x - after.x), 0, worldWidth);
    this.y = clamp(this.y + (before.y - after.y), 0, worldHeight);
  }

  screenToWorld(
    screenX: number,
    screenY: number,
    viewW: number,
    viewH: number,
  ): { x: number; y: number } {
    return {
      x: (screenX - viewW * 0.5) / this.zoom + this.x,
      y: (screenY - viewH * 0.5) / this.zoom + this.y,
    };
  }
}
