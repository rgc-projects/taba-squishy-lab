export class FixedStepAccumulator {
  private remainder = 0;

  constructor(readonly fixedDt = 1 / 60, readonly maxSubSteps = 4) {
    if (!Number.isFinite(fixedDt) || fixedDt <= 0 || !Number.isInteger(maxSubSteps) || maxSubSteps < 1) {
      throw new RangeError('Invalid fixed step or substep limit');
    }
  }

  reset(): void {
    this.remainder = 0;
  }

  advance(frameDt: number, onStep: (dt: number) => void): number {
    if (!Number.isFinite(frameDt) || frameDt <= 0) return 0;
    this.remainder += Math.min(frameDt, this.fixedDt * this.maxSubSteps);
    let steps = 0;
    while (steps < this.maxSubSteps && this.remainder >= this.fixedDt * (1 - 1e-10)) {
      this.remainder = Math.max(0, this.remainder - this.fixedDt);
      steps++;
      onStep(this.fixedDt);
    }
    return steps;
  }
}
