import { VisualEffectEvent } from "../sim/types.ts";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: "mote" | "ripple";
}

export class ParticleSystem {
  private particles: Particle[] = [];
  private ambientTimer = 0;

  emitFromEvent(event: VisualEffectEvent): void {
    switch (event.kind) {
      case "food": {
        this.spawnBurst(event.x, event.y, 8, `hsla(${event.hue ?? 46}, 85%, 70%, 0.9)`, 22, 0.7);
        this.spawnRipple(event.x, event.y, "rgba(235, 204, 120, 0.55)", 22, 0.55);
        break;
      }
      case "tree": {
        this.spawnBurst(event.x, event.y, 10, "rgba(130, 210, 140, 0.85)", 26, 0.85);
        this.spawnRipple(event.x, event.y, "rgba(130, 210, 140, 0.5)", 28, 0.6);
        break;
      }
      case "water": {
        this.spawnRipple(event.x, event.y, "rgba(120, 205, 240, 0.7)", 38, 0.8);
        this.spawnBurst(event.x, event.y, 7, "rgba(150, 220, 245, 0.8)", 24, 0.65);
        break;
      }
      case "spawn": {
        this.spawnRipple(event.x, event.y, "rgba(246, 220, 140, 0.75)", 36, 0.95);
        this.spawnBurst(event.x, event.y, 14, `hsla(${event.hue ?? 48}, 80%, 72%, 0.9)`, 34, 1.0);
        break;
      }
      case "heal": {
        this.spawnRipple(event.x, event.y, "rgba(246, 214, 118, 0.8)", 32, 0.85);
        this.spawnBurst(event.x, event.y, 12, "rgba(255, 232, 150, 0.95)", 28, 0.95);
        break;
      }
      case "birth": {
        this.spawnRipple(event.x, event.y, "rgba(155, 235, 175, 0.7)", 28, 0.9);
        this.spawnBurst(event.x, event.y, 12, `hsla(${event.hue ?? 140}, 75%, 72%, 0.9)`, 26, 1.0);
        break;
      }
      case "death": {
        this.spawnBurst(event.x, event.y, 10, "rgba(220, 225, 230, 0.55)", 14, 1.4);
        break;
      }
      case "learn": {
        this.spawnBurst(event.x, event.y, 6, "rgba(180, 238, 185, 0.85)", 18, 0.75);
        this.spawnRipple(event.x, event.y, "rgba(235, 215, 145, 0.55)", 20, 0.55);
        break;
      }
      case "pickup": {
        this.spawnBurst(event.x, event.y, 4, "rgba(235, 200, 115, 0.75)", 14, 0.45);
        break;
      }
      case "deposit": {
        this.spawnBurst(event.x, event.y, 7, "rgba(240, 208, 122, 0.85)", 20, 0.65);
        this.spawnRipple(event.x, event.y, "rgba(230, 198, 119, 0.5)", 24, 0.55);
        break;
      }
      case "hearth": {
        this.spawnRipple(event.x, event.y, "rgba(246, 218, 130, 0.75)", 42, 0.95);
        this.spawnBurst(event.x, event.y, 12, "rgba(246, 218, 130, 0.9)", 30, 0.9);
        break;
      }
      case "rain": {
        this.spawnRipple(event.x, event.y, "rgba(120, 200, 248, 0.85)", 64, 1.0);
        this.spawnBurst(event.x, event.y, 18, "rgba(165, 224, 255, 0.9)", 45, 0.95);
        break;
      }
      case "smite": {
        this.spawnRipple(event.x, event.y, "rgba(255, 240, 145, 0.95)", 85, 0.65);
        this.spawnRipple(event.x, event.y, "rgba(255, 255, 255, 0.9)", 44, 0.4);
        this.spawnBurst(event.x, event.y, 26, "rgba(255, 238, 140, 0.98)", 95, 0.75);
        break;
      }
      case "awe": {
        this.spawnBurst(event.x, event.y - 10, 6, "rgba(255, 232, 135, 0.92)", 18, 0.85);
        break;
      }
    }
  }

  private spawnBurst(
    x: number,
    y: number,
    count: number,
    color: string,
    speed: number,
    maxLife: number,
  ): void {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
      const spd = speed * (0.4 + Math.random() * 0.75);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd - 6,
        life: maxLife,
        maxLife,
        size: 1.8 + Math.random() * 2.2,
        color,
        kind: "mote",
      });
    }
  }

  private spawnRipple(
    x: number,
    y: number,
    color: string,
    maxRadius: number,
    maxLife: number,
  ): void {
    this.particles.push({
      x,
      y,
      vx: 0,
      vy: 0,
      life: maxLife,
      maxLife,
      size: maxRadius,
      color,
      kind: "ripple",
    });
  }

  update(dt: number, worldWidth: number, worldHeight: number): void {
    this.ambientTimer -= dt;
    if (this.ambientTimer <= 0 && this.particles.length < 90) {
      this.ambientTimer = 0.45;
      this.particles.push({
        x: Math.random() * worldWidth,
        y: Math.random() * worldHeight,
        vx: (Math.random() - 0.5) * 8,
        vy: -4 - Math.random() * 6,
        life: 3.5 + Math.random() * 2.5,
        maxLife: 6,
        size: 1.4 + Math.random() * 1.4,
        color: "rgba(244, 234, 185, 0.28)",
        kind: "mote",
      });
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === "mote") {
        p.vx *= 0.97;
        p.vy *= 0.97;
      }
    }
  }

  render(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      const t = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = t;
      if (p.kind === "ripple") {
        const radius = p.size * (1 - t * 0.85);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(2, radius), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
}
