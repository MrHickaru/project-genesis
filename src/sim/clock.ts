import { SIM_CONFIG } from "./config.ts";

/**
 * Fixed-timestep simulation clock.
 * Changing simulation speed scales accumulated time while stepping the exact
 * same FIXED_DT tick, preserving deterministic creature behavior across speeds.
 */
export class SimulationClock {
  paused = false;
  speed = 1;
  private accumulator = 0;

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  togglePause(): boolean {
    this.paused = !this.paused;
    return this.paused;
  }

  /**
   * Advances the clock by `realDeltaSeconds` and invokes `onStep(fixedDt)`
   * for every fixed simulation tick due.
   */
  advance(
    realDeltaSeconds: number,
    onStep: (fixedDt: number) => void,
  ): number {
    if (this.paused) return 0;

    const clamped = Math.min(realDeltaSeconds, SIM_CONFIG.MAX_FRAME_DELTA);
    this.accumulator += clamped * this.speed;

    let steps = 0;
    const maxStepsPerFrame = 24;
    while (
      this.accumulator >= SIM_CONFIG.FIXED_DT &&
      steps < maxStepsPerFrame
    ) {
      onStep(SIM_CONFIG.FIXED_DT);
      this.accumulator -= SIM_CONFIG.FIXED_DT;
      steps += 1;
    }

    // Prevent runaway backlog if frame rate stalls heavily
    if (steps >= maxStepsPerFrame) {
      this.accumulator = 0;
    }

    return steps;
  }

  resetAccumulator(): void {
    this.accumulator = 0;
  }
}
