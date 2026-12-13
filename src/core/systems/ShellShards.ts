import type { ShellShardState, Vec3 } from '../types';

export const DISH_Y = .038;

export function createShard(color: string): ShellShardState {
  return {
    active: false, bounced: false, color, scale: .14, life: 0, maxLife: 0,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0, vrz: 0,
  };
}

export function integrateShards(shards: ShellShardState[], b: Vec3, restitution: number, dt: number) {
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
        const speed = Math.min(1.65, Math.hypot(s.vx, s.vz) + dt * (1.6 + 5 * r2));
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
      s.vx *= -.22;
      s.vz *= -.22;
    }
    if (s.y <= DISH_Y && s.vy <= 0) {
      s.y = DISH_Y;
      s.vy = !s.bounced && s.vy < -.35 ? -s.vy * restitution : 0;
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
}
