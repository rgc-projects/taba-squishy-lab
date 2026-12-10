import type { FingerContact, Vec3 } from '../types';

export interface SculptStepMetrics {
  strainEnergy: number;
  strainRate: number;
  peakCompression: number;
  contactPos: Vec3;
  stretchAmount: number;
  activeFingerCount: number;
}

export interface SculptMaterialParams {
  /** Seconds to smoothly breathe back to rest shape when holdShape=false */
  recoverySec: number;
  /** 0..1 gentle jelly wobble on fast release (0 for clay/foam, 0.28 for soft Taba silicone) */
  wobble: number;
  /** Volume-preserving bulge strength when squashing/pinching */
  bulgeFactor: number;
  /** Brush radius multiplier */
  brushScale: number;
}

interface GrabAnchor {
  /** Per-vertex grab weights (0..1) */
  weights: Float32Array;
  /** Last world position of this finger */
  lastPos: Vec3;
}

/**
 * Pure TypeScript 1:1 Direct Viscoplastic 3D Deformation Engine (inspired by SculptGL / Clayable).
 * Zero stiff springs fighting the user's fingers:
 * - Press/Knead: carves deep realistic finger craters, smashes flat into a pancake,
 *   and forces displaced volume outward into juicy raised rims/bulges.
 * - Multi-Finger Pinch: clamps opposing sides inward into an hourglass waist while
 *   ballooning the middle zone upward and outward.
 * - Grab/Stretch: pulls vertices 1:1 with up to 5 simultaneous fingers (2x-3x taffy stretch!)
 *   with fast localized Laplacian smoothing to keep the surface buttery-smooth.
 * - Recovery: smooth overdamped slow-rise relaxation OR permanent clay hold-shape mode!
 */
export class SculptClayEngine {
  vertexCount = 0;
  restPos = new Float32Array(0);
  pos = new Float32Array(0);
  vel = new Float32Array(0);
  stress = new Float32Array(0);

  // CSR adjacency list for fast localized Laplacian smoothing (prevents spikes under 3x stretch)
  private adjOffsets = new Int32Array(0);
  private adjNeighbors = new Int32Array(0);
  private scratchPos = new Float32Array(0);

  private params: SculptMaterialParams = {
    recoverySec: 2.4,
    wobble: 0.14,
    bulgeFactor: 0.95,
    brushScale: 1.0,
  };
  private softnessBias = 0;
  holdShape = false;

  private grabAnchors = new Map<number, GrabAnchor>();
  private lastFingerPos = new Map<number, Vec3>();
  private prevStrain = 0;

  /** Initialize directly from any sculpted 3D mesh's vertex positions & triangle indices */
  loadMesh(
    restPositions: Float32Array,
    indices: Uint16Array | Uint32Array | null,
    params: SculptMaterialParams,
  ): void {
    this.vertexCount = restPositions.length / 3;
    this.restPos = new Float32Array(restPositions);
    this.pos = new Float32Array(restPositions);
    this.vel = new Float32Array(restPositions.length);
    this.stress = new Float32Array(this.vertexCount);
    this.scratchPos = new Float32Array(restPositions.length);
    this.params = { ...params };
    this.grabAnchors.clear();
    this.lastFingerPos.clear();
    this.prevStrain = 0;

    this.buildAdjacency(indices);
  }

  private buildAdjacency(indices: Uint16Array | Uint32Array | null): void {
    const n = this.vertexCount;
    const neighborSets: Array<Set<number>> = new Array(n);
    for (let i = 0; i < n; i++) neighborSets[i] = new Set<number>();

    const link = (a: number, b: number) => {
      if (a === b || a < 0 || b < 0 || a >= n || b >= n) return;
      neighborSets[a].add(b);
      neighborSets[b].add(a);
    };

    if (indices) {
      for (let i = 0; i + 2 < indices.length; i += 3) {
        const a = indices[i];
        const b = indices[i + 1];
        const c = indices[i + 2];
        link(a, b);
        link(b, c);
        link(c, a);
      }
    } else {
      for (let i = 0; i + 2 < n; i += 3) {
        link(i, i + 1);
        link(i + 1, i + 2);
        link(i + 2, i);
      }
    }

    let total = 0;
    for (let i = 0; i < n; i++) total += neighborSets[i].size;
    this.adjOffsets = new Int32Array(n + 1);
    this.adjNeighbors = new Int32Array(total);
    let cursor = 0;
    for (let i = 0; i < n; i++) {
      this.adjOffsets[i] = cursor;
      for (const nb of neighborSets[i]) {
        this.adjNeighbors[cursor++] = nb;
      }
    }
    this.adjOffsets[n] = cursor;
  }

  setParams(params: SculptMaterialParams): void {
    this.params = { ...params };
  }

  setSoftnessBias(bias: number): void {
    this.softnessBias = Math.max(-0.5, Math.min(0.5, bias));
  }

  reset(): void {
    this.pos.set(this.restPos);
    this.vel.fill(0);
    this.stress.fill(0);
    this.grabAnchors.clear();
    this.lastFingerPos.clear();
    this.prevStrain = 0;
  }

  /** Instant dramatic poke crater & fleshy rim bulge (e.g. tap / DevLab) */
  applyPoke(point: Vec3, dir: Vec3, strength = 0.42, radius = 0.72): void {
    const n = this.vertexCount;
    const r2 = radius * radius;
    const invR = 1 / radius;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const dx = this.pos[o] - point.x;
      const dy = this.pos[o + 1] - point.y;
      const dz = this.pos[o + 2] - point.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2 * 2.2) continue;
      const d = Math.sqrt(d2);
      const t = d * invR;
      const crater = Math.exp(-t * t * 1.4) * strength;
      const rim = t * Math.exp(-t * t * 0.85) * strength * 0.46;

      // Radial direction perpendicular to poke axis for rim expansion
      const proj = dx * dir.x + dy * dir.y + dz * dir.z;
      let rx = dx - dir.x * proj;
      let ry = dy - dir.y * proj;
      let rz = dz - dir.z * proj;
      const rLen = Math.hypot(rx, ry, rz) || 1;
      rx /= rLen;
      ry /= rLen;
      rz /= rLen;

      this.pos[o] += dir.x * crater + rx * rim * 0.65 - dir.x * rim * 0.4;
      this.pos[o + 1] = Math.max(0.025, this.pos[o + 1] + dir.y * crater + ry * rim * 0.65 - dir.y * rim * 0.4);
      this.pos[o + 2] += dir.z * crater + rz * rim * 0.65 - dir.z * rim * 0.4;
      this.stress[i] = Math.min(1, this.stress[i] + Math.exp(-t * t));
    }
    this.smoothDeformedRegion(1, 0.14);
  }

  beginStretchGrab(fingerId: number, point: Vec3, radius = 1.05): void {
    const n = this.vertexCount;
    const weights = new Float32Array(n);
    const effR = radius * (1 + this.softnessBias * 0.35);
    const r2 = effR * effR;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const dx = this.pos[o] - point.x;
      const dy = this.pos[o + 1] - point.y;
      const dz = this.pos[o + 2] - point.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < r2) {
        const u = 1 - Math.sqrt(d2) / effR;
        // Smooth bell curve so center of grab moves 1:1 with finger!
        weights[i] = u * u * (3 - 2 * u);
      }
    }
    this.grabAnchors.set(fingerId, { weights, lastPos: { ...point } });
  }

  endStretchGrab(fingerId: number): void {
    this.grabAnchors.delete(fingerId);
    this.lastFingerPos.delete(fingerId);
  }

  clearAllGrabs(): void {
    this.grabAnchors.clear();
    this.lastFingerPos.clear();
  }

  /**
   * Compute bounding box width/height/depth (useful for verifying massive squishing & pinching in tests!)
   */
  computeBounds(): { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number } {
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < this.vertexCount; i++) {
      const o = i * 3;
      const x = this.pos[o], y = this.pos[o + 1], z = this.pos[o + 2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    return { minX, maxX, minY, maxY, minZ, maxZ };
  }

  /**
   * Advance one fixed step: 1:1 direct viscoplastic sculpting + multi-finger pinch bulge
   * + pancake floor spreading + gentle slow-rise recovery (or full clay hold!).
   */
  step(dt: number, fingers: readonly FingerContact[], shellRigidity = 0): SculptStepMetrics {
    const n = this.vertexCount;
    if (n === 0) {
      return {
        strainEnergy: 0,
        strainRate: 0,
        peakCompression: 0,
        contactPos: { x: 0, y: 0.8, z: 0 },
        stretchAmount: 0,
        activeFingerCount: 0,
      };
    }

    const fingerCount = fingers.length;
    const isTouched = fingerCount > 0;
    const yieldScale = (1 + this.softnessBias * 0.55) * (1 - shellRigidity * 0.65);

    // Prune ended fingers
    const activeIds = new Set<number>();
    for (let i = 0; i < fingerCount; i++) activeIds.add(fingers[i].id);
    for (const id of this.grabAnchors.keys()) {
      if (!activeIds.has(id)) this.grabAnchors.delete(id);
    }
    for (const id of this.lastFingerPos.keys()) {
      if (!activeIds.has(id)) this.lastFingerPos.delete(id);
    }

    let peakCompression = 0;
    let stretchAmount = 0;
    const contactPos: Vec3 = { x: 0, y: 0.75, z: 0 };
    let contactW = 0;
    let needsSmoothing = false;

    // 1. Check if 2+ fingers are pinching in knead mode -> compute center bulge axis!
    let pinchActive = false;
    let pinchCenterX = 0, pinchCenterY = 0, pinchCenterZ = 0;
    let pinchAxisX = 1, pinchAxisZ = 0;
    let pinchClosingSpeed = 0;

    if (fingerCount >= 2 && fingers[0].mode === 'knead' && fingers[1].mode === 'knead') {
      pinchActive = true;
      const f0 = fingers[0];
      const f1 = fingers[1];
      pinchCenterX = (f0.pos.x + f1.pos.x) * 0.5;
      pinchCenterY = (f0.pos.y + f1.pos.y) * 0.5;
      pinchCenterZ = (f0.pos.z + f1.pos.z) * 0.5;
      const ax = f1.pos.x - f0.pos.x;
      const az = f1.pos.z - f0.pos.z;
      const aLen = Math.hypot(ax, az) || 1;
      pinchAxisX = ax / aLen;
      pinchAxisZ = az / aLen;
      // Positive when fingers are actively squeezing toward each other
      const relVx = f0.vel.x - f1.vel.x;
      const relVz = f0.vel.z - f1.vel.z;
      pinchClosingSpeed = Math.max(0, (relVx * pinchAxisX + relVz * pinchAxisZ) * 0.6 + 0.85);
    }

    // 2. Apply single-finger knead / stretch OR unified smooth multi-finger pinch!
    if (pinchActive && yieldScale > 0.1) {
      // Unified, silky-smooth symmetric two-finger hourglass pinch (ZERO spikes or diagonal skew!)
      needsSmoothing = true;
      const perpX = -pinchAxisZ;
      const perpZ = pinchAxisX;
      // Keep pinch center anchored smoothly near the toy's center XZ so off-center clicks stay symmetric!
      const anchorX = pinchCenterX * 0.35;
      const anchorZ = pinchCenterZ * 0.35;
      const clampAmt = 1.42 * Math.min(1.4, pinchClosingSpeed) * yieldScale * dt;
      const bulgeAmt = 0.58 * Math.min(1.4, pinchClosingSpeed) * yieldScale * this.params.bulgeFactor * dt;
      const minWaist = 0.44;

      for (let i = 0; i < n; i++) {
        const o = i * 3;
        const dx = this.pos[o] - anchorX;
        const dy = this.pos[o + 1] - pinchCenterY;
        const dz = this.pos[o + 2] - anchorZ;
        const alongPinch = dx * pinchAxisX + dz * pinchAxisZ;
        const acrossPinch = dx * perpX + dz * perpZ;
        const absAlong = Math.abs(alongPinch);

        // Smooth C2 flank squeeze toward waist (never creates sharp edges or inversions)
        if (absAlong > minWaist) {
          const excess = Math.min(1.2, absAlong - minWaist);
          const flankSmooth = (excess / (excess + 0.45)) * Math.exp(-(acrossPinch * acrossPinch) / 2.2);
          const inwardSign = alongPinch >= 0 ? -1 : 1;
          this.pos[o] += pinchAxisX * inwardSign * clampAmt * flankSmooth;
          this.pos[o + 2] += pinchAxisZ * inwardSign * clampAmt * flankSmooth;
          this.stress[i] = Math.min(1, Math.max(this.stress[i], flankSmooth));
          if (flankSmooth > peakCompression) peakCompression = flankSmooth;
        }

        // Smooth plump pillowy center dome bulge (strictly bounded, zero sharp peaks!)
        const centerBand = Math.exp(-(alongPinch * alongPinch) / 0.62) * Math.exp(-(acrossPinch * acrossPinch) / 2.4);
        const yHeadroom = Math.max(0, 1 - (this.pos[o + 1] - this.restPos[o + 1]) / 0.38);
        const sideHeadroom = Math.max(0, 1 - Math.abs(acrossPinch) / 1.45);
        if (centerBand > 0.04) {
          this.pos[o] += perpX * Math.sign(acrossPinch || 1) * bulgeAmt * centerBand * sideHeadroom * 0.28;
          this.pos[o + 1] += bulgeAmt * centerBand * yHeadroom * (dy >= -0.25 ? 0.88 : 0.2);
          this.pos[o + 2] += perpZ * Math.sign(acrossPinch || 1) * bulgeAmt * centerBand * sideHeadroom * 0.28;
          contactPos.x += this.pos[o] * centerBand;
          contactPos.y += this.pos[o + 1] * centerBand;
          contactPos.z += this.pos[o + 2] * centerBand;
          contactW += centerBand;
        }
      }
      // Extra gentle displacement smoothing during pinch guarantees ultra-plump silky curves!
      this.smoothDeformedRegion(2, 0.11);
      needsSmoothing = false;
    } else {
      for (let fIdx = 0; fIdx < fingerCount; fIdx++) {
        const f = fingers[fIdx];
        const prev = this.lastFingerPos.get(f.id) ?? { ...f.pos };
        const moveDx = f.pos.x - prev.x;
        const moveDy = f.pos.y - prev.y;
        const moveDz = f.pos.z - prev.z;
        this.lastFingerPos.set(f.id, { ...f.pos });

        if (f.mode === 'stretch') {
          let anchor = this.grabAnchors.get(f.id);
          if (!anchor) {
            this.beginStretchGrab(f.id, f.pos, f.radius * 1.75 * this.params.brushScale);
            anchor = this.grabAnchors.get(f.id)!;
          }
          const weights = anchor.weights;
          const deltaX = f.pos.x - anchor.lastPos.x;
          const deltaY = f.pos.y - anchor.lastPos.y;
          const deltaZ = f.pos.z - anchor.lastPos.z;
          anchor.lastPos.x = f.pos.x;
          anchor.lastPos.y = f.pos.y;
          anchor.lastPos.z = f.pos.z;

          const pullBoost = 1.18 * yieldScale;
          const moveMag = Math.hypot(deltaX, deltaY, deltaZ);
          if (moveMag > 1e-5) needsSmoothing = true;

          for (let i = 0; i < n; i++) {
            const w = weights[i];
            if (w <= 0.002) continue;
            const o = i * 3;
            this.pos[o] += deltaX * w * pullBoost;
            this.pos[o + 1] = Math.max(0.025, this.pos[o + 1] + deltaY * w * pullBoost);
            this.pos[o + 2] += deltaZ * w * pullBoost;

            if (moveMag > 0.001) {
              const stretchDist = Math.hypot(
                this.pos[o] - this.restPos[o],
                this.pos[o + 1] - this.restPos[o + 1],
                this.pos[o + 2] - this.restPos[o + 2],
              );
              if (stretchDist > stretchAmount) stretchAmount = stretchDist;
            }
            this.stress[i] = Math.min(1, Math.max(this.stress[i], w * 0.9));
            contactPos.x += this.pos[o] * w;
            contactPos.y += this.pos[o + 1] * w;
            contactPos.z += this.pos[o + 2] * w;
            contactW += w;
          }
          peakCompression = Math.max(peakCompression, Math.min(1, stretchAmount * 0.45));
        } else {
          needsSmoothing = true;
          const brushR = f.radius * 1.62 * this.params.brushScale;
          const outerR = brushR * 1.9;
          const outerR2 = outerR * outerR;
          const invBrushR = 1 / brushR;
          const sinkRate = (3.4 + f.pressure * 2.2) * yieldScale * dt;
          const bulgeRate = sinkRate * this.params.bulgeFactor * 0.68;

          for (let i = 0; i < n; i++) {
            const o = i * 3;
            const vx = this.pos[o];
            const vy = this.pos[o + 1];
            const vz = this.pos[o + 2];

            const dx = vx - f.pos.x;
            const dy = vy - f.pos.y;
            const dz = vz - f.pos.z;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 >= outerR2) continue;

            const d = Math.sqrt(d2);
            const t = d * invBrushR;
            const coreFalloff = Math.exp(-t * t * 1.35);
            const rimFalloff = t * Math.exp(-t * t * 0.82);

            const proj = dx * f.pushDir.x + dy * f.pushDir.y + dz * f.pushDir.z;
            let rx = dx - f.pushDir.x * proj;
            let ry = dy - f.pushDir.y * proj;
            let rz = dz - f.pushDir.z * proj;
            const rLen = Math.hypot(rx, ry, rz);
            if (rLen > 1e-4) {
              rx /= rLen;
              ry /= rLen;
              rz /= rLen;
            } else {
              rx = 0;
              ry = 0;
              rz = 0;
            }

            let mx = f.pushDir.x * sinkRate * coreFalloff + moveDx * coreFalloff * 1.05;
            let my = f.pushDir.y * sinkRate * coreFalloff + moveDy * coreFalloff * 1.05;
            let mz = f.pushDir.z * sinkRate * coreFalloff + moveDz * coreFalloff * 1.05;

            mx += rx * bulgeRate * rimFalloff * 0.92;
            my += ry * bulgeRate * rimFalloff * 0.45;
            mz += rz * bulgeRate * rimFalloff * 0.92;

            let nextY = vy + my;
            if (nextY < 0.08 && my < 0) {
              const excess = 0.08 - nextY;
              const horizLen = Math.hypot(vx, vz) || 1;
              mx += (vx / horizLen) * excess * 0.95;
              mz += (vz / horizLen) * excess * 0.95;
              nextY = 0.03 + (vy - 0.03) * 0.85;
            }

            this.pos[o] = vx + mx;
            this.pos[o + 1] = Math.max(0.025, nextY);
            this.pos[o + 2] = vz + mz;

            this.stress[i] = Math.min(1, Math.max(this.stress[i], coreFalloff));
            if (coreFalloff > peakCompression) peakCompression = coreFalloff;
            contactPos.x += this.pos[o] * coreFalloff;
            contactPos.y += this.pos[o + 1] * coreFalloff;
            contactPos.z += this.pos[o + 2] * coreFalloff;
            contactW += coreFalloff;
          }
        }
      }
    }

    // 4. Subtle localized Laplacian smoothing (keeps 1:1 stretches dramatic while preventing sharp spikes)
    if (needsSmoothing) {
      this.smoothDeformedRegion(1, 0.042);
    }

    // 5. Soft Viscoelastic Slow-Rise Recovery (ONLY when holdShape=false AND gently when released!)
    //    Unlike stiff jello, it NEVER snaps back violently; it oozes smoothly like real slow-rise silicone!
    const recoverySec = Math.max(0.45, this.params.recoverySec * (1 + this.softnessBias * 0.6));
    const recoverRate = this.holdShape ? 0 : isTouched ? 0.06 / recoverySec : 1.0 / recoverySec;
    const wobbleFreq = this.params.wobble > 0.02 ? 7.5 : 0;
    const velDamp = Math.exp(-6.2 * dt);

    let strainSum = 0;
    const maxDishR = 2.28;
    const maxY = 2.35;
    const maxDispFromRest = pinchActive ? 1.12 : 1.65;

    for (let i = 0; i < n; i++) {
      const o = i * 3;
      this.stress[i] *= Math.exp(-3.5 * dt);

      const errX = this.restPos[o] - this.pos[o];
      const errY = this.restPos[o + 1] - this.pos[o + 1];
      const errZ = this.restPos[o + 2] - this.pos[o + 2];

      if (!this.holdShape && recoverRate > 0) {
        if (!isTouched && wobbleFreq > 0) {
          const k = recoverRate * 1.45;
          this.vel[o] = (this.vel[o] + errX * k * wobbleFreq * dt) * velDamp;
          this.vel[o + 1] = (this.vel[o + 1] + errY * k * wobbleFreq * dt) * velDamp;
          this.vel[o + 2] = (this.vel[o + 2] + errZ * k * wobbleFreq * dt) * velDamp;
          this.pos[o] += (errX * recoverRate + this.vel[o] * this.params.wobble) * dt;
          this.pos[o + 1] += (errY * recoverRate + this.vel[o + 1] * this.params.wobble) * dt;
          this.pos[o + 2] += (errZ * recoverRate + this.vel[o + 2] * this.params.wobble) * dt;
        } else {
          const stepAlpha = Math.min(1, recoverRate * dt);
          this.pos[o] += errX * stepAlpha;
          this.pos[o + 1] += errY * stepAlpha;
          this.pos[o + 2] += errZ * stepAlpha;
          this.vel[o] *= velDamp;
          this.vel[o + 1] *= velDamp;
          this.vel[o + 2] *= velDamp;
        }
      }

      // Soft displacement limit + dish containment (prevents runaway blow-up under prolonged holds)
      const dxR = this.pos[o] - this.restPos[o];
      const dyR = this.pos[o + 1] - this.restPos[o + 1];
      const dzR = this.pos[o + 2] - this.restPos[o + 2];
      const dR = Math.hypot(dxR, dyR, dzR);
      if (dR > maxDispFromRest) {
        const s = maxDispFromRest / dR;
        this.pos[o] = this.restPos[o] + dxR * s;
        this.pos[o + 1] = this.restPos[o + 1] + dyR * s;
        this.pos[o + 2] = this.restPos[o + 2] + dzR * s;
      }

      if (this.pos[o + 1] < 0.025) this.pos[o + 1] = 0.025;
      if (this.pos[o + 1] > maxY) this.pos[o + 1] = maxY;
      const r = Math.hypot(this.pos[o], this.pos[o + 2]);
      if (r > maxDishR) {
        const s = maxDishR / r;
        this.pos[o] *= s;
        this.pos[o + 2] *= s;
      }

      strainSum += Math.hypot(
        this.pos[o] - this.restPos[o],
        this.pos[o + 1] - this.restPos[o + 1],
        this.pos[o + 2] - this.restPos[o + 2],
      );
    }

    if (contactW > 1e-4) {
      contactPos.x /= contactW;
      contactPos.y /= contactW;
      contactPos.z /= contactW;
    } else if (fingerCount > 0) {
      contactPos.x = fingers[0].pos.x;
      contactPos.y = fingers[0].pos.y;
      contactPos.z = fingers[0].pos.z;
    }

    const strainEnergy = Math.min(2.0, strainSum / (n * 0.42));
    const strainRate = Math.min(8.0, Math.abs(strainEnergy - this.prevStrain) / dt);
    this.prevStrain = strainEnergy;

    return {
      strainEnergy,
      strainRate,
      peakCompression,
      contactPos,
      stretchAmount,
      activeFingerCount: fingerCount,
    };
  }

  /** Fast localized Laplacian smoothing on deformed vertices to eliminate polygon creases */
  private smoothDeformedRegion(iterations: number, lambda: number): void {
    const n = this.vertexCount;
    const pos = this.pos;
    const rest = this.restPos;
    const scratch = this.scratchPos;
    const offsets = this.adjOffsets;
    const neighbors = this.adjNeighbors;

    for (let iter = 0; iter < iterations; iter++) {
      scratch.set(pos);
      for (let i = 0; i < n; i++) {
        const start = offsets[i];
        const end = offsets[i + 1];
        const deg = end - start;
        if (deg === 0) continue;

        const o = i * 3;
        // Only smooth vertices that are actually displaced from rest pose!
        // Preserves crisp sculpted details (cat toe beans, strawberry seeds, pudding ribs) when untouched.
        const dispSq =
          (pos[o] - rest[o]) ** 2 +
          (pos[o + 1] - rest[o + 1]) ** 2 +
          (pos[o + 2] - rest[o + 2]) ** 2;
        if (dispSq < 0.004) continue;

        let avgDx = 0, avgDy = 0, avgDz = 0;
        for (let e = start; e < end; e++) {
          const nb = neighbors[e] * 3;
          // Smooth the DISPLACEMENT field (pos - rest), NOT raw positions — preserves sculpted toe-bean relief!
          avgDx += pos[nb] - rest[nb];
          avgDy += pos[nb + 1] - rest[nb + 1];
          avgDz += pos[nb + 2] - rest[nb + 2];
        }
        const invDeg = 1 / deg;
        const curDx = pos[o] - rest[o];
        const curDy = pos[o + 1] - rest[o + 1];
        const curDz = pos[o + 2] - rest[o + 2];

        scratch[o] = rest[o] + curDx + (avgDx * invDeg - curDx) * lambda;
        scratch[o + 1] = Math.max(0.025, rest[o + 1] + curDy + (avgDy * invDeg - curDy) * lambda);
        scratch[o + 2] = rest[o + 2] + curDz + (avgDz * invDeg - curDz) * lambda;
      }
      pos.set(scratch);
    }
  }

  /** Sample current deformed position of a vertex index (for add-ins / bubbles / shell) */
  sampleVertex(index: number, out: Vec3): void {
    const clamped = Math.max(0, Math.min(this.vertexCount - 1, index));
    const o = clamped * 3;
    out.x = this.pos[o];
    out.y = this.pos[o + 1];
    out.z = this.pos[o + 2];
  }
}
