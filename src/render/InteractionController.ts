import * as T from 'three';
import type { GameEngine } from '../core/GameEngine';
import type { FingerContact } from '../core/types';
import type { ToolPose } from './meshes/MacroToolProp';

export const MAX_TOUCH_RINGS = 6;
const up = new T.Vector3(0,1,0);
const front = new T.Vector3(0,0,1);
const mirror = new T.Vector3(-1,1,-1);
const zeroVel = new T.Vector3();
const tmpMove = new T.Vector3();
const tmpPos = new T.Vector3();
const tmpDir = new T.Vector3();
const tmpVel = new T.Vector3();
const tmpOld = new T.Vector3();
const tmpNormal = new T.Vector3();

interface Drag {
  id: number;
  mode: FingerContact['mode'] | 'orbit';
  pinch: boolean;
  point: T.Vector3;
  target: T.Vector3;
  plane: T.Plane;
  normal: T.Vector3;
  x: number;
  y: number;
  pressure: number;
  holdSec?: number;
  touchRamp: boolean;
  initialRadius: number;
}

function halo() {
  const material = new T.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, side: T.DoubleSide,
    blending: T.AdditiveBlending,
    uniforms: { pressure: { value: .6 } },
    vertexShader: `
      varying vec2 vCenter;
      void main() {
        vCenter = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 vCenter;
      uniform float pressure;
      void main() {
        float d = abs(length(vCenter) - .72);
        float a = .48 * exp(-58. * d) + .13 * exp(-14. * d);
        gl_FragColor = vec4(1.,.86,.76,a * (.51 + .39 * pressure));
      }`,
  });
  const mesh = new T.Mesh(new T.PlaneGeometry(2,2), material);
  mesh.renderOrder = 12;
  mesh.visible = false;
  return mesh;
}

export class InteractionController {
  private readonly drags = new Map<number, Drag>();
  private hoverHit: { point: T.Vector3; normal: T.Vector3 } | null = null;
  private readonly ray = new T.Raycaster();
  private readonly ndc = new T.Vector2();
  private readonly rings = Array.from({ length: MAX_TOUCH_RINGS }, halo);
  private readonly abort = new AbortController();
  private rect: { left: number; top: number; width: number; height: number } | null = null;
  private lastHoverPickMs = 0;
  private yaw = 0;
  private pitch = .95;
  private distance = 6.6;
  private targetYaw = 0;
  private targetPitch = .95;
  private targetDistance = 6.6;
  private focus = .73;

  constructor(private canvas: HTMLCanvasElement, private camera: T.PerspectiveCamera, scene: T.Scene,
    private engine: GameEngine, private surface: () => T.Mesh, private unlock: () => void) {
    canvas.style.touchAction = 'none';
    scene.add(...this.rings);
    const options = { signal: this.abort.signal };
    canvas.addEventListener('pointerdown', this.down, options);
    canvas.addEventListener('pointermove', this.move, options);
    canvas.addEventListener('pointerleave', () => { this.hoverHit = null; }, options);
    canvas.addEventListener('pointerup', this.end, options);
    canvas.addEventListener('pointercancel', this.end, options);
    canvas.addEventListener('lostpointercapture', this.end, options);
    canvas.addEventListener('contextmenu', e => e.preventDefault(), options);
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 0 ? .005 : .09);
      this.targetDistance = T.MathUtils.clamp(this.targetDistance + delta, 4.4, 9.8);
    }, { ...options, passive: false });
    window.addEventListener('blur', this.cancel, options);
  }

  frame(focus: number, pitch: number, distance: number) {
    this.focus = focus;
    this.yaw = this.targetYaw = 0;
    this.pitch = this.targetPitch = T.MathUtils.clamp(pitch,.28,1.32);
    this.distance = this.targetDistance = T.MathUtils.clamp(distance,4.4,9.8);
    this.updateCamera(1);
  }

  private updateCamera(k: number) {
    this.yaw += (this.targetYaw - this.yaw) * k;
    this.pitch += (this.targetPitch - this.pitch) * k;
    this.distance += (this.targetDistance - this.distance) * k;
    const r = this.distance * Math.cos(this.pitch);
    this.camera.position.set(r * Math.sin(this.yaw), this.focus + this.distance * Math.sin(this.pitch),
      r * Math.cos(this.yaw));
    this.camera.lookAt(0,this.focus,0);
    this.camera.updateMatrixWorld();
  }

  invalidateBounds() { this.rect = null; }

  get isCameraMoving(): boolean {
    return this.drags.size > 0
      || Math.abs(this.targetYaw - this.yaw) > .001
      || Math.abs(this.targetPitch - this.pitch) > .001
      || Math.abs(this.targetDistance - this.distance) > .01;
  }

  private aim(e: PointerEvent) {
    const rect = this.rect ?? (this.rect = this.canvas.getBoundingClientRect());
    this.ndc.set(2 * (e.clientX - rect.left) / rect.width - 1, 1 - 2 * (e.clientY - rect.top) / rect.height);
    this.ray.setFromCamera(this.ndc, this.camera);
  }

  private pressure(e: PointerEvent) {
    if (e.pointerType === 'mouse') return .86;
    if (e.pointerType === 'pen') return .12 + .88 * T.MathUtils.clamp(e.pressure, 0, 1);
    return Math.min(1, .56 + .55 * (e.pressure || .5));
  }

  private get macro() { return this.engine.tool === 'spoon' || this.engine.tool === 'stamp'; }

  private pick(e: PointerEvent) {
    this.aim(e);
    const hit = this.ray.intersectObject(this.surface(),false)[0];
    if (!hit) return null;
    const normal = (hit.normal ?? hit.face?.normal ?? up).clone().transformDirection(hit.object.matrixWorld);
    return { point: hit.point, normal };
  }

  getToolPose(): ToolPose | null {
    if (!this.macro) return null;
    for (const d of this.drags.values()) {
      if (d.mode !== 'orbit') return { pos: d.target, normal: d.normal, active: true, pressing: true, pressure: d.pressure };
    }
    const hit = this.hoverHit;
    return hit && { pos: hit.point, normal: hit.normal, active: true, pressing: false, pressure: 0 };
  }

  private down = (e: PointerEvent) => {
    if (this.drags.size >= 5 || this.drags.has(e.pointerId)) return;
    this.rect = this.canvas.getBoundingClientRect();
    const first = this.drags.values().next().value;
    if (first?.mode === 'orbit') return;
    const tool = this.engine.tool;
    let hit = tool === 'orbit' || e.button === 2 ? null : this.pick(e);
    // When multi-touch pinching/grabbing on mobile, fingers 2-5 often land slightly outside
    // the 3D toy silhouette; snap them cleanly onto the active grab plane so touches never drop.
    if (!hit && first && !this.macro) {
      this.aim(e);
      const planeHit = this.ray.ray.intersectPlane(first.plane, tmpMove);
      if (planeHit) {
        const bounds = this.engine.getCurrentToy().bounds;
        const max = this.engine.isSlimeFluidMode() ? this.engine.slimeField.radius : Math.max(bounds.x, bounds.z);
        const dist = Math.hypot(planeHit.x, planeHit.z);
        if (dist <= max * 1.25) {
          const k = Math.max(1, dist / max);
          hit = {
            point: new T.Vector3(planeHit.x / k, planeHit.y, planeHit.z / k),
            normal: up.clone(),
          };
        }
      }
    }
    if (first && !hit) return;
    this.unlock();
    if (this.macro) this.hoverHit = hit;
    const point = hit?.point ?? new T.Vector3();
    const mode = !hit ? 'orbit' : tool === 'stretch' ? 'stretch' : 'knead';
    const pinch = first?.pinch ?? (tool === 'pinch' || (tool === 'knead' && e.shiftKey));
    // Android touchscreens often report low contact-area pressure (0.1–0.35);
    // keep the hold ramp active unless true force sensing exceeds 0.55.
    const touchRamp = e.pointerType === 'touch' && e.pressure <= .55;
    const ramp = (e.pointerType === 'mouse' || touchRamp) && mode === 'knead' && !this.macro;
    const planeAxis = mode === 'stretch' && !this.engine.isSlimeFluidMode()
      ? this.camera.getWorldDirection(new T.Vector3()) : up;
    const normal = hit?.normal ?? up.clone();
    const initialPressure = ramp ? .62 : this.pressure(e);
    const drag: Drag = {
      id: e.pointerId, mode, pinch, point, target: point.clone(), normal,
      plane: new T.Plane().setFromNormalAndCoplanarPoint(planeAxis,point),
      x: e.clientX, y: e.clientY, pressure: initialPressure, holdSec: ramp ? 0 : undefined,
      touchRamp, initialRadius: Math.hypot(point.x, point.z),
    };
    this.canvas.setPointerCapture(e.pointerId);
    this.drags.set(e.pointerId, drag);
    if (first?.pinch && this.drags.size === 2) {
      this.engine.endFingerContact(-first.id - 1);
      this.contact(first, zeroVel, false);
    }
    if (hit) this.contact(drag, zeroVel, true);
  };

  private move = (e: PointerEvent) => {
    const drag = this.drags.get(e.pointerId);
    if (!drag && this.drags.size) return;
    if (this.macro && drag?.mode !== 'orbit') {
      const now = typeof performance !== 'undefined' ? performance.now() : 0;
      if (!drag && now - this.lastHoverPickMs < 32) return;
      this.lastHoverPickMs = now;
      const hit = this.hoverHit = this.pick(e);
      if (drag && hit) {
        drag.target.copy(hit.point);
        drag.normal.copy(hit.normal);
        drag.pressure = this.pressure(e);
        return;
      }
    }
    if (!drag) return;
    if (drag.mode === 'orbit') {
      this.targetYaw -= (e.clientX - drag.x) * .008;
      this.targetPitch = T.MathUtils.clamp(this.targetPitch + (e.clientY - drag.y) * .007,.28,1.32);
    } else {
      this.aim(e);
      const point = this.ray.ray.intersectPlane(drag.plane, tmpMove);
      if (point) {
        if (drag.mode === 'knead' || this.engine.isSlimeFluidMode()) {
          const max = this.engine.isSlimeFluidMode() ? this.engine.slimeField.radius : 2.12;
          const k = Math.max(1, Math.hypot(point.x,point.z) / max);
          point.x /= k;
          point.z /= k;
        }
        drag.target.copy(point);
        if (drag.touchRamp && e.pressure > .55) drag.holdSec = undefined;
        if (drag.holdSec === undefined) drag.pressure = this.pressure(e);
      }
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
  };

  private contact(d: Drag, velocity: T.Vector3, start: boolean, restoreMirror = false) {
    if (d.mode === 'orbit') return;
    const p = tmpPos.copy(d.point), dir = tmpDir.copy(d.normal).lerp(up,.54).normalize().negate();
    const vel = tmpVel.copy(velocity);
    let pressure = d.pressure;
    const mirrored = d.pinch && this.drags.size === 1;
    if (mirrored) {
      const radius = Math.hypot(p.x,p.z);
      pressure = T.MathUtils.clamp(pressure + .48 * (d.initialRadius - radius), .12, 1);
      if (radius < .08) p.x = .08;
      dir.set(-p.x,0,-p.z).normalize();
    } else if (d.mode === 'knead' && !this.engine.isSlimeFluidMode() && this.drags.size >= 2) {
      let cx = 0, cz = 0, others = 0;
      for (const other of this.drags.values()) {
        if (other !== d && other.mode === 'knead') {
          cx += other.point.x;
          cz += other.point.z;
          others++;
        }
      }
      if (others > 0) {
        const dx = cx / others - p.x;
        const dz = cz / others - p.z;
        const len = Math.hypot(dx, dz);
        if (len > .04) {
          tmpNormal.set(dx / len, 0, dz / len);
          // Blend genuine inward multi-finger squeeze with downward press.
          dir.lerp(tmpNormal, d.pinch ? 1 : .72).normalize();
          pressure = T.MathUtils.clamp(pressure + .12, .12, 1);
        }
      }
    }
    for (let i = 0; i < (mirrored ? 2 : 1); i++) {
      // Pointer IDs can be hundreds apart. Keep the mirror in its own range.
      const id = i ? -d.id - 1 : d.id;
      if (i) { p.multiply(mirror); dir.multiply(mirror); vel.multiply(mirror); }
      if (start || (i && restoreMirror)) this.engine.beginFingerContact(id,p,dir,d.mode,pressure);
      else this.engine.moveFingerContact(id,p,dir,vel,pressure);
    }
  }

  private end = (e: PointerEvent) => {
    if (e.type === 'pointercancel' || e.pointerType === 'touch') this.hoverHit = null;
    const drag = this.drags.get(e.pointerId);
    if (!drag) return;
    this.drags.delete(e.pointerId);
    if (drag.mode === 'orbit') return;
    this.engine.endFingerContact(drag.id);
    if (drag.pinch) {
      const remaining = this.drags.values().next().value;
      if (remaining) this.contact(remaining, zeroVel, false, true);
      else this.engine.endFingerContact(-drag.id - 1);
    }
  };

  cancel = () => {
    this.hoverHit = null;
    const ids = [...this.drags.keys()];
    this.drags.clear();
    for (const id of ids) {
      if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
    }
    this.engine.clearAllFingers();
    for (const ring of this.rings) ring.visible = false;
  };

  update(dt: number) {
    this.updateCamera(1 - Math.exp(-13 * dt));
    for (const d of this.drags.values()) {
      if (d.mode === 'orbit') continue;
      if (d.holdSec !== undefined) {
        d.holdSec = Math.min(.24, d.holdSec + dt);
        const load = T.MathUtils.smoothstep(d.holdSec, 0, d.touchRamp ? .22 : .18);
        d.pressure = .62 + .32 * load;
      }
      tmpOld.copy(d.point);
      d.point.lerp(d.target, this.macro || d.mode === 'stretch' ? 1 : 1 - Math.exp(-39 * dt));
      tmpVel.copy(d.point).sub(tmpOld).divideScalar(Math.max(.001,dt)).clampLength(0,8);
      this.contact(d, tmpVel, false);
    }
    const fingers = this.engine.getActiveFingers();
    this.rings.forEach((ring, i) => {
      const f = fingers[i];
      ring.visible = !!f;
      if (!f) return;
      const primary = this.drags.get(f.id);
      const src = (primary ?? this.drags.get(-f.id - 1))?.normal ?? up;
      tmpNormal.copy(src);
      if (!primary) tmpNormal.multiply(mirror);
      ring.position.copy(f.pos).addScaledVector(tmpNormal,.026);
      ring.quaternion.setFromUnitVectors(front, tmpNormal);
      ring.material.uniforms.pressure.value = f.pressure;
      ring.scale.setScalar(.17 + f.pressure * .115);
    });
  }

  dispose() {
    this.cancel();
    this.abort.abort();
    for (const ring of this.rings) {
      ring.removeFromParent();
      ring.geometry.dispose();
      ring.material.dispose();
    }
  }
}
