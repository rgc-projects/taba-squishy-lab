import type { EventBus } from '../events/EventBus';
import type { ShellPlateState, ShellShardState, Vec3 } from '../types';

const MAX_SHARDS = 72;

// 14 well-distributed plate directions covering top, crown, and upper sides
const PLATE_DIRECTIONS: Vec3[] = [
  { x: 0, y: 1, z: 0 },
  { x: 0.72, y: 0.69, z: 0 },
  { x: -0.72, y: 0.69, z: 0 },
  { x: 0, y: 0.69, z: 0.72 },
  { x: 0, y: 0.69, z: -0.72 },
  { x: 0.52, y: 0.68, z: 0.52 },
  { x: -0.52, y: 0.68, z: 0.52 },
  { x: 0.52, y: 0.68, z: -0.52 },
  { x: -0.52, y: 0.68, z: -0.52 },
  { x: 0.96, y: 0.28, z: 0 },
  { x: -0.96, y: 0.28, z: 0 },
  { x: 0, y: 0.28, z: 0.96 },
  { x: 0, y: 0.28, z: -0.96 },
  { x: 0.68, y: 0.25, z: 0.68 },
];

/**
 * Crispy Wax / Sugar Shell Fracture System (pure logic, zero DOM).
 * Manages 14 Voronoi-like shell plates that accumulate local pressing stress,
 * crack with hairline fissures, then shatter into pooled 3D tumbling shards.
 */
export class ShellSystem {
  enabled = false;
  color = '#ff2f5e';
  readonly plates: ShellPlateState[] = [];
  readonly shards: ShellShardState[] = [];

  private perfectAwarded = false;
  private rng: () => number;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
    for (let i = 0; i < PLATE_DIRECTIONS.length; i++) {
      const d = PLATE_DIRECTIONS[i];
      const len = Math.hypot(d.x, d.y, d.z) || 1;
      this.plates.push({
        id: i,
        dir: { x: d.x / len, y: d.y / len, z: d.z / len },
        stress: 0,
        cracked: false,
        shattered: false,
      });
    }
    for (let i = 0; i < MAX_SHARDS; i++) {
      this.shards.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: 0,
        vry: 0,
        vrz: 0,
        scale: 0.14,
        life: 0,
        maxLife: 2.2,
        color: this.color,
      });
    }
  }

  setRng(rng: () => number): void {
    this.rng = rng;
  }

  configure(enabled: boolean, color: string): void {
    this.enabled = enabled;
    this.color = color;
    this.recoat(color, false);
  }

  recoat(color: string, emitEvent?: EventBus | false): void {
    this.color = color;
    this.perfectAwarded = false;
    for (const plate of this.plates) {
      plate.stress = 0;
      plate.cracked = false;
      plate.shattered = false;
    }
    if (emitEvent) {
      this.enabled = true;
      emitEvent.emit('shell:recoated', { color });
    }
  }

  /** Remaining intact shell ratio (0..1), used to add crunchy rigidity before cracking */
  getIntactRatio(): number {
    if (!this.enabled) return 0;
    let intact = 0;
    for (const p of this.plates) {
      if (!p.shattered) intact += p.cracked ? 0.45 : 1;
    }
    return intact / this.plates.length;
  }

  getShatteredCount(): number {
    let count = 0;
    for (const p of this.plates) {
      if (p.shattered) count++;
    }
    return count;
  }

  getShatteredRatio(): number {
    if (!this.enabled) return 0;
    return this.getShatteredCount() / this.plates.length;
  }

  getActiveShardCount(): number {
    let count = 0;
    for (const s of this.shards) {
      if (s.active) count++;
    }
    return count;
  }

  /** Apply pressing stress at a contact point relative to toy center */
  applyPressure(
    contactPos: Vec3,
    toyCenter: Vec3,
    compression: number,
    dt: number,
    bus: EventBus,
  ): void {
    if (!this.enabled || compression < 0.08) return;

    const dx = contactPos.x - toyCenter.x;
    const dy = contactPos.y - toyCenter.y;
    const dz = contactPos.z - toyCenter.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const nx = dx / len;
    const ny = dy / len;
    const nz = dz / len;

    for (const plate of this.plates) {
      if (plate.shattered) continue;
      const align = plate.dir.x * nx + plate.dir.y * ny + plate.dir.z * nz;
      if (align < 0.25) continue;

      const gain = compression * (align - 0.15) * 4.4 * dt;
      plate.stress = Math.min(1, plate.stress + gain);

      if (!plate.cracked && plate.stress >= 0.34) {
        plate.cracked = true;
        bus.emit('shell:crack', {
          plateId: plate.id,
          pos: { ...contactPos },
          intensity: Math.min(1, compression * 1.1),
        });
      }

      if (plate.stress >= 0.72) {
        this.shatterPlate(plate, contactPos, bus);
      }
    }
  }

  /** Instantly shatter all remaining plates (for DevLab or celebratory burst) */
  shatterAll(toyCenter: Vec3, bus: EventBus): void {
    if (!this.enabled) return;
    for (const plate of this.plates) {
      if (plate.shattered) continue;
      const pos: Vec3 = {
        x: toyCenter.x + plate.dir.x * 1.1,
        y: Math.max(0.2, toyCenter.y + plate.dir.y * 1.0),
        z: toyCenter.z + plate.dir.z * 1.1,
      };
      this.shatterPlate(plate, pos, bus);
    }
  }

  private shatterPlate(plate: ShellPlateState, pos: Vec3, bus: EventBus): void {
    plate.cracked = true;
    plate.shattered = true;
    plate.stress = 1;

    // Spawn 6 chunky crisp 3D tumbling candy shards from the pool
    for (let k = 0; k < 6; k++) {
      this.spawnShard(pos, plate.dir);
    }

    const shatteredCount = this.getShatteredCount();
    bus.emit('shell:shatter', {
      plateId: plate.id,
      pos: { ...pos },
      normal: { ...plate.dir },
      color: this.color,
      shatteredCount,
      totalPlates: this.plates.length,
    });

    if (!this.perfectAwarded && shatteredCount >= Math.ceil(this.plates.length * 0.72)) {
      this.perfectAwarded = true;
      bus.emit('shell:perfect_shatter', { bonusCoins: 20 });
    }
  }

  private spawnShard(origin: Vec3, dir: Vec3): void {
    let slot = this.shards.find((s) => !s.active);
    if (!slot) {
      // Recycle oldest shard
      slot = this.shards[0];
      for (const s of this.shards) {
        if (s.life > slot.life) slot = s;
      }
    }
    const spread = 1.6;
    slot.active = true;
    slot.x = origin.x + (this.rng() - 0.5) * 0.3;
    slot.y = Math.max(0.15, origin.y + (this.rng() - 0.5) * 0.25);
    slot.z = origin.z + (this.rng() - 0.5) * 0.3;
    slot.vx = dir.x * (1.8 + this.rng() * 1.8) + (this.rng() - 0.5) * spread;
    slot.vy = 1.6 + this.rng() * 2.4;
    slot.vz = dir.z * (1.8 + this.rng() * 1.8) + (this.rng() - 0.5) * spread;
    slot.rx = this.rng() * Math.PI * 2;
    slot.ry = this.rng() * Math.PI * 2;
    slot.rz = this.rng() * Math.PI * 2;
    slot.vrx = (this.rng() - 0.5) * 14;
    slot.vry = (this.rng() - 0.5) * 14;
    slot.vrz = (this.rng() - 0.5) * 14;
    slot.scale = 0.16 + this.rng() * 0.13;
    slot.life = 0;
    slot.maxLife = 2.6 + this.rng() * 1.2;
    slot.color = this.color;
  }

  stepShards(dt: number): void {
    const gravity = -11.5;
    for (const s of this.shards) {
      if (!s.active) continue;
      s.life += dt;
      if (s.life >= s.maxLife) {
        s.active = false;
        continue;
      }
      s.vy += gravity * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.rx += s.vrx * dt;
      s.ry += s.vry * dt;
      s.rz += s.vrz * dt;

      if (s.y < 0.04) {
        s.y = 0.04;
        s.vy = Math.abs(s.vy) * 0.38;
        s.vx *= 0.72;
        s.vz *= 0.72;
        s.vrx *= 0.65;
        s.vry *= 0.65;
        s.vrz *= 0.65;
      }
    }
  }
}
