import type { StampPatternId } from '../types';

// Distances use brush radii, with -z toward the top of the motif. Reflect
// across the centerline so the lobes and pairs of toes are exactly symmetric.
function heart(x: number, z: number): number {
  const u = x - .37, v = z + .31;
  // The straight sides meet the circular lobes at a common tangent.
  return (v < 0 || .8 * v < .6 * u ? Math.hypot(u, v) : .8 * u + .6 * v) - .466;
}

function bean(x: number, z: number, rx: number, rz: number): number {
  return (Math.hypot(x / rx, z / rz) - 1) * Math.min(rx, rz);
}

function paw(x: number, z: number): number {
  const pad = bean(x, z - .19 - .43 * x * x, .51, .34);
  const inner = bean(x - .225, z + .55, .165, .22);
  const outer = bean(x - .625 + .28 * (z + .21), z + .21, .16, .21);
  return Math.min(pad, inner, outer);
}

function star(x: number, z: number): number {
  const tip = Math.cos(5 * Math.atan2(x, -z));
  return Math.hypot(x, z) - (.68 + .21 * tip + .045 * tip * tip);
}

export function stampImprintDepth(dx: number, dz: number, radius: number, pattern: StampPatternId): number {
  if (!(radius > 0)) return 0;
  const x = Math.abs(dx) / radius, z = dz / radius;
  if (x > 1.1 || Math.abs(z) > 1.1) return 0;
  const distance = pattern === 'heart' ? heart(x, z) : pattern === 'paw' ? paw(x, z) : star(x, z);
  // Cubic bevel with zero slope at both ends keeps the molded edges smooth.
  const t = Math.min(1, Math.max(0, .5 - distance / .18));
  return t * t * (3 - 2 * t);
}

export function spoonScoopDepth(dx: number, dz: number, radius: number): { depth: number; rim: number } {
  if (!(radius > 0)) return { depth: 0, rim: 0 };
  const q = (dx / (.88 * radius)) ** 2 + (dz / (1.2 * radius)) ** 2;
  const depth = Math.max(0, 1 - q) ** 2;
  const rim = Math.max(0, 1 - ((q - 1.04) / .56) ** 2) ** 2;
  return { depth, rim };
}
