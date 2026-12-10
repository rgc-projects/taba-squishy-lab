/**
 * Fixed-step accumulator decoupling physics tick (120Hz) from variable render frame rates (60/90/120Hz).
 * Explicitly reset ONLY on start/restart/exit — never zeroed inside the frame loop.
 */
export class FixedStepAccumulator {
  private accumulator = 0;
  readonly fixedDt: number;
  readonly maxSubsteps: number;

  constructor(fixedDt = 1 / 120, maxSubsteps = 6) {
    this.fixedDt = fixedDt;
    this.maxSubsteps = maxSubsteps;
  }

  reset(): void {
    this.accumulator = 0;
  }

  advance(frameDtSec: number, onStep: (dt: number) => void): number {
    const clamped = Math.max(0, Math.min(0.05, frameDtSec));
    this.accumulator += clamped;
    let steps = 0;
    while (this.accumulator >= this.fixedDt && steps < this.maxSubsteps) {
      onStep(this.fixedDt);
      this.accumulator -= this.fixedDt;
      steps++;
    }
    if (steps === this.maxSubsteps && this.accumulator > this.fixedDt * 2) {
      this.accumulator = this.fixedDt;
    }
    return steps;
  }
}
