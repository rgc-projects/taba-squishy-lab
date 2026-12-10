import type { EventBus } from '../events/EventBus';
import type { SlimeFluidField } from '../physics/SlimeFluidField';
import type { InternalBubbleState, Vec3 } from '../types';

const BUBBLE_COUNT = 18;

/**
 * Manages embedded air bubbles / popping boba inside crystal slime & berry toys.
 * Rides along swirling fluid currents in SlimeFluidField mode or sits inside sculpted toys,
 * swelling slightly under finger pressure before popping with crisp ASMR bursts!
 */
export class BubbleSystem {
  enabled = false;
  readonly bubbles: InternalBubbleState[] = [];
  private rng: () => number;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
    for (let i = 0; i < BUBBLE_COUNT; i++) {
      this.bubbles.push({
        id: i,
        u: 0,
        v: 0.45,
        w: 0,
        radius: 0.11,
        popped: false,
        regrowTimer: 0,
        worldPos: { x: 0, y: 0.5, z: 0 },
        stress: 0,
      });
    }
    this.reseed();
  }

  setRng(rng: () => number): void {
    this.rng = rng;
  }

  configure(enabled: boolean): void {
    this.enabled = enabled;
    this.reseed();
  }

  reseed(): void {
    for (let i = 0; i < this.bubbles.length; i++) {
      const b = this.bubbles[i];
      const frac = (i + 0.5) / this.bubbles.length;
      const angle = i * 2.3999632;
      const r = 0.25 + Math.sqrt(frac) * 1.18;
      // Store home (x, y, z) directly in (u, v, w)
      b.u = Math.cos(angle) * r;
      b.w = Math.sin(angle) * r;
      b.v = 0.36 + (i % 5) * 0.12;
      b.worldPos.x = b.u;
      b.worldPos.y = b.v;
      b.worldPos.z = b.w;
      b.radius = 0.11 + this.rng() * 0.06;
      b.popped = false;
      b.regrowTimer = 0;
      b.stress = 0;
    }
  }

  getRemainingCount(): number {
    if (!this.enabled) return 0;
    let count = 0;
    for (const b of this.bubbles) {
      if (!b.popped) count++;
    }
    return count;
  }

  step(
    dt: number,
    slimeField: SlimeFluidField | null,
    fingers: readonly { pos: Vec3; pressure: number }[],
    compression: number,
    bus: EventBus,
  ): void {
    if (!this.enabled) return;

    const isInteracting = fingers.length > 0;
    for (const b of this.bubbles) {
      if (b.popped) {
        b.regrowTimer += dt;
        if (b.regrowTimer >= 6.5) {
          b.popped = false;
          b.regrowTimer = 0;
          b.stress = 0;
          b.worldPos.x = b.u;
          b.worldPos.z = b.w;
        }
        continue;
      }

      if (slimeField) {
        // Drift smoothly along swirling slime currents!
        const vel = slimeField.sampleVelocityWorld(b.worldPos.x, b.worldPos.z);
        b.worldPos.x += vel.vx * dt * 0.65;
        b.worldPos.z += vel.vz * dt * 0.65;
        const r = Math.hypot(b.worldPos.x, b.worldPos.z);
        if (r > slimeField.radius * 0.84) {
          const s = (slimeField.radius * 0.84) / r;
          b.worldPos.x *= s;
          b.worldPos.z *= s;
        }
        const h = slimeField.sampleHeightWorld(b.worldPos.x, b.worldPos.z);
        b.worldPos.y = Math.max(0.14, h * 0.82);
      } else {
        b.worldPos.x = b.u * 0.62;
        b.worldPos.y = b.v + 0.12;
        b.worldPos.z = b.w * 0.62;
      }

      let nearFactor = 0;
      if (isInteracting) {
        for (let f = 0; f < fingers.length; f++) {
          const fp = fingers[f].pos;
          const d = Math.hypot(
            b.worldPos.x - fp.x,
            b.worldPos.z - fp.z,
          );
          if (d < 0.92) {
            const nf = (1 - d / 0.92) * Math.max(0.55, compression, fingers[f].pressure * 0.85);
            if (nf > nearFactor) nearFactor = nf;
          }
        }
      }

      if (nearFactor > 0.01) {
        b.stress = Math.min(1, b.stress + nearFactor * dt * 4.2);
      } else {
        b.stress = Math.max(0, b.stress - dt * 1.1);
      }

      if (b.stress >= 0.68) {
        b.popped = true;
        b.regrowTimer = 0;
        b.stress = 0;
        bus.emit('bubble:pop', {
          bubbleId: b.id,
          pos: { ...b.worldPos },
          intensity: Math.min(1, 0.6 + compression * 0.4),
          remaining: this.getRemainingCount(),
        });
      }
    }
  }
}
