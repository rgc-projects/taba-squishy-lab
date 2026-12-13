import type { EventBus } from '../EventBus';
import type { SlimeFluidField } from '../physics/SlimeFluidField';
import type { FingerContact, InternalBubbleState, Vec3 } from '../types';

const fullRadius = (id: number) => .074 + (id % 5) * .012;

export class BubbleSystem {
  enabled = false;
  readonly bubbles: InternalBubbleState[] = [];
  private bounds: Vec3 = { x: 1.19, y: 1.05, z: 1.16 };

  configure(enabled: boolean, bounds = this.bounds): void {
    this.enabled = enabled;
    this.bounds = bounds;
    this.reseed();
  }

  reseed(): void {
    this.bubbles.length = 0;
    if (!this.enabled) return;
    const b = this.bounds;
    for (let id = 0; id < 20; id++) {
      // Golden-angle packing inside the upper half of the ellipsoid.
      const r = .81 * Math.sqrt((id + .5) / 20);
      const u = .5 + .5 * r * Math.cos(id * 2.39996);
      const w = .5 + .5 * r * Math.sin(id * 2.39996);
      const v = .5 + (.21 + .12 * Math.sin(id * 4)) * Math.sqrt(1 - r * r);
      const worldPos = { x: (2 * u - 1) * b.x, y: .03 + 2 * v * b.y, z: (2 * w - 1) * b.z };
      this.bubbles.push({ id, u, v, w, worldPos, radius: fullRadius(id),
        popped: false, regrowTimer: 0, stress: 0 });
    }
  }

  getRemainingCount(): number {
    return this.bubbles.filter(b => !b.popped).length;
  }

  step(dt: number, fluid: SlimeFluidField | null, fingers: readonly FingerContact[],
    compression: number, bus: EventBus): void {
    if (!this.enabled) return;
    for (const bubble of this.bubbles) {
      const pos = bubble.worldPos;
      if (fluid) pos.y = Math.max(.04, fluid.sampleHeightWorld(pos.x, pos.z) - bubble.radius);
      if (bubble.popped) {
        bubble.regrowTimer = Math.max(0, bubble.regrowTimer - dt);
        if (!bubble.regrowTimer) {
          bubble.popped = false;
          bubble.radius = .01;
          bus.emit('bubble:regrow', { bubbleId: bubble.id, pos: { ...pos } });
        }
        continue;
      }
      // Give the new film half a second to inflate before it can pop again.
      const radius = fullRadius(bubble.id);
      if (bubble.radius < radius) {
        bubble.radius = Math.min(radius, bubble.radius + radius * 2 * dt);
        continue;
      }
      let load = 0;
      for (const f of fingers) {
        const speed = Math.hypot(f.vel.x, f.vel.y, f.vel.z);
        // Sustained pressure equilibrates. A new stroke or a moving pad can reload the film.
        const age = f.holdSec ?? 0;
        const activity = Math.max(Math.min(1, speed * 1.8), Math.exp(-Math.max(0, age - .58) * 6));
        if (activity < .01 || f.mode === 'stretch') continue;
        const dx = f.pos.x - pos.x, dz = f.pos.z - pos.z;
        const dy = fluid ? 0 : (f.pos.y - pos.y) * .48;
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const weight = Math.max(0, 1 - distance / (f.radius + 2 * bubble.radius));
        const local = fluid ? Math.max(0, .54 - fluid.sampleHeightWorld(pos.x, pos.z)) : compression;
        load += activity * weight * (f.pressure * (.5 + local) + .22 * Math.min(5, speed));
      }
      bubble.stress = Math.max(0, bubble.stress + dt * (load * 7 - .56));
      if (bubble.stress < 1) continue;
      bubble.popped = true;
      bubble.stress = 0;
      bubble.regrowTimer = 3.5 + .19 * (bubble.id % 9);
      bus.emit('bubble:pop', { bubbleId: bubble.id, pos: { ...pos },
        intensity: Math.min(1, .4 + load), remaining: this.getRemainingCount() });
    }
  }
}
