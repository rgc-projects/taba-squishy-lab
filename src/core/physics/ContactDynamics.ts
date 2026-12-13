import type { FingerContact, Vec3 } from '../types';

export function extension({ pos, anchor }: FingerContact) {
  return anchor ? Math.hypot(pos.x - anchor.x, pos.y - anchor.y, pos.z - anchor.z) : 0;
}

// Shear follows actual travel, not the number of pointer events between ticks.
export function moveContact(f: FingerContact, pos: Vec3, pushDir: Vec3, vel: Vec3, pressure: number) {
  if (f.tool === 'knead' && f.shear) {
    const x = f.shear.x + pos.x - f.pos.x, z = f.shear.z + pos.z - f.pos.z;
    const scale = Math.max(1, Math.hypot(x, z) / .19);
    f.shear.x = x / scale;
    f.shear.z = z / scale;
  }
  f.pos = { ...pos };
  f.pushDir = { ...pushDir };
  f.vel = { ...vel };
  f.pressure = pressure;
  if (f.anchor) f.peakPull = Math.max(f.peakPull ?? 0, extension(f));
}

export function advanceContacts(fingers: readonly FingerContact[], dt: number, plasticity: number) {
  const slip = Math.exp(-dt / (.055 + .085 * plasticity));
  for (const f of fingers) {
    f.holdSec = (f.holdSec ?? 0) + dt;
    if (f.shear) { f.shear.x *= slip; f.shear.z *= slip; }
  }
}

// Choose the moving pad for spatial feedback instead of always using the first finger.
export function dominantContact(fingers: readonly FingerContact[]) {
  let best = -1, lead: FingerContact | undefined;
  for (const f of fingers) {
    const speed = Math.hypot(f.vel.x, f.vel.y, f.vel.z);
    const weight = speed + .25 * f.pressure + .15 * Math.min(1, extension(f));
    if (weight > best) { best = weight; lead = f; }
  }
  return lead;
}
