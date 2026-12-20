import type { ShellShardState, Vec3 } from '../types';

export const DISH_Y = .038;

export function createShard(color: string): ShellShardState {
  return {
    active: false, bounced: false, color, scale: .14, life: 0, maxLife: 0,
    sx: 1, sz: 1, tint: 0, crumb: false,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0, vrz: 0,
  };
}

export function launchShard(pool: ShellShardState[], rng: () => number, color: string,
  origin: Vec3, dir: Vec3, index: number, crumb = false) {
  const s = pool.find(piece => !piece.active);
  if (!s) return;
  // Stratified silhouettes and takeoff directions even for a dead-center hit.
  const angle = index * 2.4 + (rng() - .5) * 1.2 + Math.atan2(dir.z, dir.x);
  const dx = Math.cos(angle), dz = Math.sin(angle);
  const scatter = (crumb ? .62 : .36) + rng() * .46;
  const outward = .52 + rng() * .64;
  const splinter = index % 3 === 1;
  s.active = true;
  s.bounced = false;
  s.color = color;
  s.crumb = crumb;
  s.life = 0;
  s.maxLife = crumb ? 5.5 + rng() * 2 : 6.5 + rng() * 2;
  s.scale = crumb ? .030 + rng() * .019 : .084 + rng() * .054;
  s.sx = (splinter ? 1.38 : .82) + rng() * .38;
  s.sz = splinter ? .34 + rng() * .22 : .72 + rng() * .44;
  s.tint = rng();
  // Distribute sub-pieces across the breaking plate area rather than a single point.
  const spread = crumb ? .24 : .20;
  s.x = origin.x + dx * (.08 + rng() * spread);
  s.y = Math.max(.15, origin.y + (rng() - .25) * .16);
  s.z = origin.z + dz * (.08 + rng() * spread);
  s.vx = dir.x * outward + dx * scatter;
  s.vy = (crumb ? .84 : .51) + rng() * .8;
  s.vz = dir.z * outward + dz * scatter;
  s.rx = rng() * Math.PI * 2;
  s.ry = rng() * Math.PI * 2;
  s.rz = rng() * Math.PI * 2;
  const spin = crumb ? 22 : 15;
  s.vrx = (rng() - .5) * spin;
  s.vry = (rng() - .5) * spin;
  s.vrz = (rng() - .5) * spin;
}

export function integrateShards(shards: ShellShardState[], b: Vec3, restitution: number, dt: number) {
  let strongest: ShellShardState | undefined, impulse = 0;
  for (const s of shards) {
    if (!s.active) continue;
    s.life += dt;
    if (s.life >= s.maxLife) {
      s.active = false;
      continue;
    }
    if (s.y === DISH_Y && !s.vy && !s.vx && !s.vz) continue;
    s.vy -= 11.5 * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.z += s.vz * dt;
    s.rx += s.vrx * dt;
    s.ry += s.vry * dt;
    s.rz += s.vrz * dt;

    // Roll descending flakes off a dome proxy instead of letting top pieces
    // fall through the core and disappear underneath the toy.
    const r2 = (s.x / b.x) ** 2 + (s.z / b.z) ** 2;
    if (s.vy < 0 && r2 < 1 && s.y > b.y) {
      const surface = b.y * (1 + Math.sqrt(1 - r2)) + .06;
      if (s.y < surface) {
        const angle = Math.atan2(s.z, s.x);
        // A face-down chunk drags more than a narrow, tumbling splinter.
        const terminal = (s.crumb ? .84 : .51) + .59 * Math.abs(Math.sin(s.rx)) + .22 * (s.sx - s.sz);
        const speed = Math.min(terminal, Math.hypot(s.vx, s.vz) + dt * (1.6 + 5 * r2));
        s.vx = Math.cos(angle) * speed;
        s.vz = Math.sin(angle) * speed;
        s.y = Math.min(surface, s.y + dt * 1.5);
        s.vy = 0;
      }
    }
    const radius = Math.hypot(s.x, s.z);
    if (radius > 2.14) {
      s.x *= 2.14 / radius;
      s.z *= 2.14 / radius;
      const inward = (s.vx * s.x + s.vz * s.z) / (2.14 * 2.14);
      if (inward > 0) {
        s.vx -= s.x * inward * 1.38;
        s.vz -= s.z * inward * 1.38;
      }
    }
    if (s.y <= DISH_Y && s.vy <= 0) {
      s.y = DISH_Y;
      // Use the incoming speed, not the (material-dependent) rebound speed.
      if (!s.bounced && !s.crumb && s.vy < -.35 && -s.vy * s.scale > impulse) {
        strongest = s;
        impulse = -s.vy * s.scale;
      }
      const bounce = s.crumb ? Math.min(1, restitution * 1.24) : restitution;
      s.vy = !s.bounced && s.vy < -.35 ? -s.vy * bounce : 0;
      s.bounced = true;
      s.vx *= .62;
      s.vz *= .62;
      s.vrx *= .52;
      s.vry *= .52;
      s.vrz *= .52;
      // The broad face tips flat as sliding friction arrests the last bounce.
      s.rx += (Math.round(s.rx / Math.PI) * Math.PI - s.rx) * .42;
      s.rz += (Math.round(s.rz / Math.PI) * Math.PI - s.rz) * .42;
      if (!s.vy && Math.hypot(s.vx, s.vz) < .01) {
        s.vx = s.vz = s.vrx = s.vry = s.vrz = 0;
      }
    }
  }
  if (strongest) {
    const { x, y, z } = strongest;
    return { pos: { x, y, z }, intensity: Math.min(1, impulse / .86) };
  }
}
