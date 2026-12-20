import * as T from 'three';
import { SHELL_BY_ID } from '../core/data/toys';
import { shellCenterY } from '../core/systems/ShellSystem';
import type { GameEngine } from '../core/GameEngine';
import { InteractionController } from './InteractionController';
import { isMobileDevice } from '../platform/BrowserCompat';
import { StudioStage } from './StudioStage';
import { SquishyMaterialLibrary, applyToyMaterial } from './materials/SquishyMaterialLibrary';
import { CrispyGlazeLayer } from './meshes/CrispyGlazeLayer';
import { IridescentBagMesh } from './meshes/IridescentBagMesh';
import { MacroToolProp } from './meshes/MacroToolProp';
import { SlimePoolRenderer } from './meshes/SlimePoolRenderer';
import {
  createDefaultBearFaceTexture, createDefaultBunnyFaceTexture, createSculptedToy, type SculptedToyMeshData,
} from './meshes/SculptedToyFactory';
import { VISUAL_PROFILES } from './profiles/VisualProfileRegistry';
import { VfxBurstSystem } from './vfx/VfxBurstSystem';

const bowlBounds = { minX: -1.76, maxX: 1.76, minY: 0, maxY: .94, minZ: -1.76, maxZ: 1.76 };

function edgeLength(p: Float32Array, a: number, b: number) {
  return Math.sqrt((p[a] - p[b]) ** 2 + (p[a + 1] - p[b + 1]) ** 2 + (p[a + 2] - p[b + 2]) ** 2);
}

// Measure local strain, so moving a whole region rigidly doesn't frost it.
function strainField(data: SculptedToyMeshData) {
  const { indices, restPositions, geometry } = data;
  const inverse = new Float32Array(indices.length);
  const stress = geometry.attributes.aStress;
  const next = (i: number) => i % 3 === 2 ? i - 2 : i + 1;
  for (let i = 0; i < indices.length; i++) {
    const length = edgeLength(restPositions, 3 * indices[i], 3 * indices[next(i)]);
    inverse[i] = 1 / Math.max(.0001, length);
  }
  return (pos: Float32Array) => {
    stress.array.fill(0);
    for (let i = 0; i < indices.length; i++) {
      const a = indices[i], b = indices[next(i)];
      const ratio = edgeLength(pos, 3 * a, 3 * b) * inverse[i];
      stress.array[a] = Math.max(stress.array[a], Math.min(1, Math.abs(ratio - 1) * 1.32));
    }
    stress.needsUpdate = true;
  };
}

export class SquishyRenderer {
  readonly scene = new T.Scene();
  readonly camera = new T.PerspectiveCamera(40,1,.08,55);
  private readonly captureCam = new T.PerspectiveCamera(39, 1, .08, 55);
  readonly renderer: T.WebGLRenderer;
  currentFps = 0;

  private readonly stage: StudioStage;
  private readonly library = new SquishyMaterialLibrary();
  private readonly bag = new IridescentBagMesh();
  private readonly toolProp = new MacroToolProp();
  private readonly pool: SlimePoolRenderer;
  private readonly vfx: VfxBurstSystem;
  private readonly input: InteractionController;
  private readonly off: (() => void)[];
  private readonly face = createDefaultBearFaceTexture();
  private readonly bunnyFace = createDefaultBunnyFaceTexture();
  private toy?: T.Mesh<T.BufferGeometry,T.MeshPhysicalMaterial>;
  private data?: SculptedToyMeshData;
  private glaze?: CrispyGlazeLayer;
  private stress?: (pos: Float32Array) => void;
  private photo: T.Texture | null = null;
  private photoUrl: string | null = null;
  private palette = '';
  private time = 0;
  private frames = 0;
  private frameCount = 0;
  private uploads = 0;
  private readonly frameTimes = new Float32Array(120);
  private lastSculptRev = -1;
  private bounds = bowlBounds;
  private appearanceDirty = true;
  private highQuality = true;
  private lastW = 0;
  private lastH = 0;
  private readonly mobile = isMobileDevice();
  private lastDpr = 0;
  private idleSec = 0;
  private shadowCooldown = 0;
  private deformTick = 0;
  private elapsed = 0;
  private crinkle = 0;
  private disposed = false;

  get geometryUploads() { return this.uploads; }
  get framesRendered() { return this.frameCount; }
  get p95FrameMs() {
    const n = Math.min(this.frameCount, this.frameTimes.length);
    return n ? this.frameTimes.slice(0, n).sort()[Math.ceil(n * .95) - 1] : 0;
  }

  constructor(private host: HTMLElement, private engine: GameEngine, unlockAudio: () => void = () => {}) {
    const renderer = this.renderer = new T.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'default' });
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.domElement.className = 'squishy-canvas';
    host.appendChild(renderer.domElement);
    this.stage = new StudioStage(this.scene, renderer, VISUAL_PROFILES[engine.settings.visualProfile], engine.settings.dishSkin);
    this.pool = new SlimePoolRenderer(engine);
    this.toolProp.setPattern(engine.stampPattern);
    this.scene.add(this.pool.group, this.pool.bubbles, this.bag.mesh, this.toolProp.group);
    // The burst system owns shatter, pop, sprinkle and completion subscriptions.
    this.vfx = new VfxBurstSystem(this.scene, engine);
    this.input = new InteractionController(renderer.domElement, this.camera, this.scene, engine,
      () => this.toy ?? this.pool.surface, unlockAudio);
    const { bus } = engine;
    this.off = [
      bus.on('toy:changed', () => { this.wakeFromIdle(); this.rebuild(); }),
      bus.on('diy:updated', () => { this.wakeFromIdle(); this.refreshAppearance(); }),
      bus.on('profile:changed', e => { this.wakeFromIdle(); this.stage.applyProfile(VISUAL_PROFILES[e.profile], engine.settings.dishSkin); }),
      bus.on('dish:changed', e => { this.wakeFromIdle(); this.stage.applyDish(VISUAL_PROFILES[engine.settings.visualProfile], e.dishSkin); }),
      bus.on('settings:changed', () => { this.wakeFromIdle(); this.resize(); }),
      bus.on('tool:changed', () => { this.wakeFromIdle(); this.input.cancel(); }),
      bus.on('stamp:changed', e => this.toolProp.setPattern(e.pattern)),
      bus.on('mode:changed', () => {
        this.wakeFromIdle();
        this.input.cancel();
        this.setPourTarget(null);
        this.bag.resetSealSweep();
      }),
      bus.on('bag:crinkle', e => { this.crinkle = Math.max(this.crinkle, e.intensity); }),
      bus.on('craft:bag_seal', e => this.bag.setSealSweep(e.progress, e.sealed)),
      bus.on('craft:glaze_coat', e => this.ensureGlaze().startCoatAnimation(e.freezeSpray)),
      bus.on('craft:pour_fx', () => (this.toy ? this.library : this.pool.library).startAutoPour()),
      bus.on('craft:pour_state', ({ active, completed, progress }) => {
        this.setPourTarget(!completed && (active || progress < .999) ? progress : null);
      }),
    ];
    this.rebuild();
    this.resize();
  }

  private setPourTarget(progress: number | null) {
    this.library.setPourTarget(progress);
    this.pool.library.setPourTarget(progress);
  }

  private releaseToy() {
    this.glaze?.dispose();
    this.glaze = undefined;
    this.toy?.removeFromParent();
    this.data?.geometry.dispose();
    this.toy = this.data = this.stress = undefined;
    this.vfx.addins.configure('none');
  }

  private rebuild() {
    this.input.cancel();
    this.releaseToy();
    this.bag.reset();
    this.crinkle = 0;
    this.palette = '';
    this.setPourTarget(null);
    const toy = this.engine.getCurrentToy();
    if (!this.engine.isSlimeFluidMode()) {
      const data = this.data = createSculptedToy(toy, this.engine.getMaterialPreset(), this.mobile);
      this.engine.bindSculptMesh(data.restPositions, data.indices);
      this.stress = strainField(data);
      const mesh = this.toy = new T.Mesh(data.geometry, this.library.material);
      mesh.castShadow = mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.palette = this.engine.recipe.paletteId;
    }
    const pitch = { cat_paw: 1.04, cloud_bear: .39, waffle: .96, pudding: .64, berry: .61, slime_pool: 1.08,
      toast: .96, macaron: .47, bunny: .35 };
    this.input.frame(toy.shape === 'slime_pool' ? .41 : toy.bounds.y * .86, pitch[toy.shape], 6.8);
    this.refreshAppearance();
    this.sync(0);
  }

  refreshAppearance(): void {
    if (this.disposed) return;
    this.appearanceDirty = true;
    const { recipe } = this.engine;
    this.loadPhoto(recipe.customImageDataUrl);
    this.pool.group.visible = !this.toy;
    this.bag.mesh.visible = recipe.bagEnabled;
    if (!this.bag.mesh.visible) this.bag.reset();
    if (!this.data) {
      this.pool.refreshAppearance();
      this.vfx.addins.configure(this.pool.suspendedAddin, this.pool.sheet);
    } else {
      if (this.palette !== recipe.paletteId) {
        this.data.recolor(this.engine.getMaterialPreset());
        this.palette = recipe.paletteId;
      }
      this.applySurface();
      this.vfx.addins.configure(recipe.addin, this.data, recipe.toyId);
    }
    if (recipe.shellEnabled) this.ensureGlaze();
    if (this.glaze) this.glaze.group.visible = recipe.shellEnabled;
  }

  private ensureGlaze() {
    const style = SHELL_BY_ID[this.engine.recipe.shellStyle];
    if (!this.glaze) {
      this.glaze = new CrispyGlazeLayer(this.data ?? this.pool.sheet, this.engine.shell,
        shellCenterY(this.engine.getCurrentToy().bounds.y), style);
      this.glaze.setQuality(this.engine.settings.highQuality);
      this.scene.add(this.glaze.group);
    } else {
      this.glaze?.setStyle(style);
    }
    return this.glaze;
  }

  private applySurface() {
    const toy = this.engine.selectedToyId;
    const map = this.photo ?? (toy === 'cloud_bear' ? this.face : toy === 'jelly_bunny' ? this.bunnyFace : null);
    // Avoid expensive full-scene offscreen transmission double-pass on mobile WebViews;
    // preserve full clearcoat, SSS glow, rim highlight, glitter, and subtle alpha translucency.
    applyToyMaterial(this.library.material, this.engine.getMaterialPreset(), this.engine.recipe, map,
      this.engine.settings.highQuality && !this.mobile);
  }

  setCustomPhoto(dataUrl: string | null): void {
    if (this.disposed) return;
    if (this.engine.recipe.customImageDataUrl !== dataUrl) this.engine.updateRecipe({ customImageDataUrl: dataUrl });
    else this.refreshAppearance();
  }

  private loadPhoto(url: string | null) {
    if (url === this.photoUrl) return;
    this.photoUrl = url;
    this.photo?.dispose();
    this.photo = null;
    if (!url || !url.startsWith('data:image/')) return;
    new T.TextureLoader().load(url, map => {
      if (this.disposed || this.photoUrl !== url) { map.dispose(); return; }
      this.photo?.dispose();
      this.photo = map;
      map.colorSpace = T.SRGBColorSpace;
      map.anisotropy = 4;
      const aspect = map.image.width / map.image.height;
      map.center.set(.5,.5);
      map.repeat.set(Math.min(1, 1 / aspect), Math.min(1, aspect));
      if (this.toy) this.applySurface();
    }, undefined, () => { /* Keep the palette or default face if the image is invalid. */ });
  }

  resize(zen = false): void {
    if (this.disposed) return;
    const w = this.host.clientWidth || window.innerWidth, h = this.host.clientHeight || window.innerHeight;
    const high = this.engine.settings.highQuality;
    if (high !== this.highQuality) {
      this.highQuality = high;
      this.stage.setQuality(high);
      this.glaze?.setQuality(high);
      if (this.toy) this.applySurface();
      else this.pool.refreshAppearance();
    }
    const maxDpr = this.mobile ? (high ? 1.35 : 1.0) : (high ? 2 : 1.25);
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.renderer.transmissionResolutionScale = this.mobile ? .4 : (high ? .85 : .5);
    if (w !== this.lastW || h !== this.lastH || dpr !== this.lastDpr) {
      this.lastW = w;
      this.lastH = h;
      this.lastDpr = dpr;
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
      this.input.invalidateBounds();
      this.stage.markShadowDirty();
    }
    // A centered camera needs room for the near seal on the widest bag.
    // Without packaging we can move closer while retaining the full silhouette.
    const span = !zen ? Math.max(.37, .356 * h / w) : this.bag.mesh.visible
      ? Math.max(.41, .36 * h / w) : Math.max(.325, .296 * h / w);
    this.camera.fov = T.MathUtils.radToDeg(2 * Math.atan(span));
    this.camera.aspect = w / h;
    if (zen) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w,h,0,Math.round(h * (w < h ? .089 : .052)),w,h);
  }

  private sync(dt: number) {
    const { sculpt } = this.engine;
    const fluidChanged = this.pool.update(this.time,dt);
    const changed = this.data ? sculpt.revision !== this.lastSculptRev : fluidChanged;
    const fingers = this.engine.getActiveFingers();
    if (this.data && changed) {
      const geometry = this.data.geometry;
      const attr = geometry.attributes.position;
      attr.array.set(sculpt.pos);
      attr.needsUpdate = true;
      const fullMeshUpdate = !this.mobile || this.appearanceDirty || fingers.length === 0 || (this.deformTick++ & 1) === 0;
      if (fullMeshUpdate) {
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();
        this.stress?.(sculpt.pos);
      }
      this.bounds = sculpt.computeBounds();
      this.lastSculptRev = sculpt.revision;
    }
    if (changed) this.uploads++;
    const bounds = this.data ? this.bounds : bowlBounds;
    if (this.data) this.library.update(this.time,dt,bounds.maxY);
    const surface = this.data ? sculpt : this.pool.sheet;
    const glazeChanged = this.glaze?.update(surface, dt, changed || this.appearanceDirty);
    this.toolProp.update(this.engine.tool, this.input.getToolPose(), dt);
    const refit = this.appearanceDirty || changed || glazeChanged || fingers.length > 0
      || this.crinkle >= .001 || this.bag.animating;
    // Keep the wrapped inclusions and their supporting film in the same pose while asleep.
    this.vfx.update(this.time, dt, !this.bag.mesh.visible || refit || this.engine.recipe.addin === 'holo_glitter');
    if (this.bag.mesh.visible && refit) {
      this.bag.update(surface,bounds,fingers,this.crinkle,this.time,
        this.glaze?.coatingPositions, this.data ? undefined : this.pool.lip, this.vfx.addins.inclusionPositions);
    }
    if (this.shadowCooldown > 0) this.shadowCooldown = Math.max(0, this.shadowCooldown - dt);
    const shadowDirty = changed || glazeChanged || this.appearanceDirty || this.engine.shell.getActiveShardCount() > 0;
    if (shadowDirty) {
      if (!this.mobile || this.appearanceDirty || this.shadowCooldown <= 0) {
        this.stage.markShadowDirty();
        if (this.mobile) this.shadowCooldown = .065;
      }
    }
    const active = changed || glazeChanged || this.appearanceDirty || fingers.length > 0
      || this.crinkle >= .002 || this.bag.animating || this.engine.shell.getActiveShardCount() > 0
      || this.engine.mode === 'craft' || this.input.isCameraMoving;
    this.idleSec = active ? 0 : Math.min(10, this.idleSec + dt);
    this.appearanceDirty = false;
    this.crinkle *= Math.exp(-8 * dt);
    this.stage.updateContactShadow(bounds);
  }

  get isThermallyIdle(): boolean { return this.idleSec >= 1.5; }

  wakeFromIdle(): void { this.idleSec = 0; }

  sampleInput(dtSec: number) {
    if (!this.disposed) this.input.update(dtSec);
  }

  cancelInput() { this.input.cancel(); }

  render(dtSec: number, frameMs = dtSec * 1000): void {
    if (this.disposed) return;
    this.time += dtSec;
    this.frameTimes[this.frameCount++ % this.frameTimes.length] = frameMs;
    this.frames++;
    this.elapsed += frameMs / 1000;
    if (this.elapsed >= .5) {
      this.currentFps = Math.round(this.frames / this.elapsed);
      this.frames = 0;
      this.elapsed = 0;
    }
    this.stage.update(dtSec);
    this.sync(dtSec);
    this.renderer.render(this.scene,this.camera);
  }

  captureThumbnail(): string | null {
    return this.captureSquare(240, 'image/jpeg');
  }

  captureStudioPhoto(size = 640): string | null {
    return this.captureSquare(size, 'image/png');
  }

  private captureSquare(size: number, format: 'image/jpeg' | 'image/png'): string | null {
    if (this.disposed || !Number.isInteger(size) || size <= 0) return null;
    const renderer = this.renderer, view = renderer.getViewport(new T.Vector4());
    const side = Math.min(view.z,view.w), canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx || !side) return null;
    // Transmission targets in r172 are keyed by camera ID. Never clone per shot.
    const camera = this.captureCam;
    this.sync(0);
    camera.quaternion.copy(this.camera.quaternion);
    camera.aspect = 1;
    const b = this.data ? this.bounds : bowlBounds;
    const center = new T.Vector3(b.maxX + b.minX, b.maxY + b.minY, b.maxZ + b.minZ).multiplyScalar(.5);
    // Allow for the porcelain rim as well as the sculpt in both photo formats.
    center.y *= .5;
    let distance = Math.max(8.12, Math.max(b.maxX-b.minX,b.maxY-b.minY,b.maxZ-b.minZ) * 1.87);
    if (this.bag.mesh.visible) {
      // Fit the projected corners at the current orbit, including near seals.
      const points = this.bag.mesh.geometry.attributes.position;
      const inverse = camera.quaternion.clone().invert(), v = new T.Vector3();
      const scale = 1.045 / Math.tan(T.MathUtils.degToRad(39 / 2));
      for (let i = 0; i < points.count; i++) {
        v.fromBufferAttribute(points, i).sub(center).applyQuaternion(inverse);
        distance = Math.max(distance, v.z + scale * Math.max(Math.abs(v.x), Math.abs(v.y)));
      }
    }
    camera.position.set(0,0,distance).applyQuaternion(camera.quaternion).add(center);
    camera.fov = 39;
    camera.updateProjectionMatrix();
    const hidden = this.scene.children.filter(obj => obj.visible &&
      (obj.renderOrder === 12 || obj === this.toolProp.group || obj === this.vfx.bursts.group));
    const src = renderer.domElement;
    // Small displays need a larger drawing buffer for a true full-resolution photo.
    const grow = format === 'image/png' && Math.min(src.width, src.height) < size;
    const original = grow ? renderer.getSize(new T.Vector2()) : null;
    const ratio = grow ? renderer.getPixelRatio() : 1;
    try {
      for (const obj of hidden) obj.visible = false;
      if (grow) renderer.setDrawingBufferSize(size, size, 1);
      else renderer.setViewport(0,0,side,side);
      renderer.render(this.scene,camera);
      const crop = Math.min(src.width,src.height);
      if (format === 'image/png') ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src,0,src.height-crop,crop,crop,0,0,size,size);
      return format === 'image/png' ? canvas.toDataURL(format) : canvas.toDataURL(format,.81);
    } catch { return null; }
    finally {
      canvas.width = canvas.height = 0;
      for (const obj of hidden) obj.visible = true;
      if (original) renderer.setDrawingBufferSize(original.x, original.y, ratio);
      renderer.setViewport(view);
      renderer.render(this.scene,this.camera);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.off) off();
    this.input.dispose();
    this.toolProp.dispose();
    this.releaseToy();
    this.stage.dispose();
    this.bag.dispose();
    this.pool.dispose();
    this.vfx.dispose();
    this.library.dispose();
    this.face.dispose();
    this.bunnyFace.dispose();
    this.photo?.dispose();
    this.renderer.domElement.remove();
    this.renderer.dispose();
  }
}
