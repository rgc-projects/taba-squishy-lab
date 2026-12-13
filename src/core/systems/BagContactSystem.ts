import type { EventBus } from '../EventBus';
import type { FingerContact, Vec3 } from '../types';

interface Stroke {
  pos: Vec3;
  direction: Vec3;
  travel: number;
  run: number;
}

// A fold loads over distance, then snaps sooner when the stroke reverses.
// Keep paths separate: switching the leading finger must not stretch the film.
export class BagContactSystem {
  private strokes = new Map<number, Stroke>();
  private cooldown = 0;

  reset() {
    this.strokes.clear();
    this.cooldown = 0;
  }

  release(id: number) { this.strokes.delete(id); }

  step(fingers: readonly FingerContact[], strain: number, dt: number, bus: EventBus) {
    this.cooldown -= dt;
    if (!fingers.length || strain <= .01) return;
    for (const { id, pos, pressure } of fingers) {
      const stroke = this.strokes.get(id);
      if (!stroke) {
        if (!this.strokes.size) {
          bus.emit('bag:crinkle', { pos: { ...pos }, intensity: Math.min(1, strain * 2), gesture: 'contact' });
        }
        this.strokes.set(id, { pos: { ...pos }, direction: { x: 0, y: 0, z: 0 }, travel: 0, run: 0 });
        continue;
      }
      const dx = pos.x - stroke.pos.x, dy = pos.y - stroke.pos.y, dz = pos.z - stroke.pos.z;
      const step = Math.hypot(dx, dy, dz);
      if (step < .008) continue;
      Object.assign(stroke.pos, pos);
      const d = stroke.direction;
      const reverse = stroke.run > .09 && dx * d.x + dy * d.y + dz * d.z < -.48 * step;
      d.x = dx / step; d.y = dy / step; d.z = dz / step;
      stroke.run = reverse ? step : stroke.run + step;
      stroke.travel = reverse ? .2 + step : stroke.travel + step;
      if (this.cooldown > 0 || (!reverse && stroke.travel < .31 - .08 * pressure)) continue;
      const speed = Math.min(1, step / Math.max(.001, dt * 3.5));
      const intensity = Math.min(1, .16 + .25 * pressure + .33 * speed + .25 * strain + (reverse ? .17 : 0));
      bus.emit('bag:crinkle', { pos: { ...pos }, intensity, gesture: reverse ? 'turn' : 'drag' });
      stroke.travel = 0;
      this.cooldown = .11;
    }
  }
}
