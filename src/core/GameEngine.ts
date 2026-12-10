import { GLAZE_BY_ID, TOY_BY_ID } from './data/toys';
import { EventBus } from './events/EventBus';
import { FixedStepAccumulator } from './FixedStepAccumulator';
import { SculptClayEngine, type SculptMaterialParams } from './physics/SculptClayEngine';
import { SlimeFluidField } from './physics/SlimeFluidField';
import { BubbleSystem } from './systems/BubbleSystem';
import { CraftProgressSystem } from './systems/CraftProgressSystem';
import { ShellSystem } from './systems/ShellSystem';
import type {
  DiyConfig,
  EngineTelemetry,
  FingerContact,
  GameSettings,
  InteractionTool,
  SaveDataV1,
  ToyDefinition,
  ToyId,
  Vec3,
} from './types';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  // Convert sRGB to Linear color space for Three.js vertexColors so slime hues stay rich & vibrant!
  const toLinear = (c: number) => Math.pow(c / 255, 2.2);
  return [toLinear((n >> 16) & 255), toLinear((n >> 8) & 255), toLinear(n & 255)];
}

/** Headless fallback UV-sphere mesh so Vitest can test SculptClayEngine without Three.js */
function buildHeadlessEllipsoid(bx: number, by: number, bz: number): {
  pos: Float32Array;
  indices: Uint16Array;
} {
  const segU = 18;
  const segV = 12;
  const verts: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= segV; j++) {
    const phi = (j / segV) * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    for (let i = 0; i <= segU; i++) {
      const theta = (i / segU) * Math.PI * 2;
      verts.push(
        Math.cos(theta) * sinP * bx,
        (cosP * 0.5 + 0.5) * (2 * by) + 0.03,
        Math.sin(theta) * sinP * bz,
      );
    }
  }
  const stride = segU + 1;
  for (let j = 0; j < segV; j++) {
    for (let i = 0; i < segU; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return { pos: new Float32Array(verts), indices: new Uint16Array(idx) };
}

export const DEFAULT_SETTINGS: GameSettings = {
  masterVolume: 0.82,
  asmrVolume: 0.9,
  hapticsEnabled: true,
  visualProfile: 'cream_studio',
  highQuality: true,
  defaultTool: 'knead',
};

const MAX_FINGERS = 5;

const SCULPT_PRESETS: Record<ToyId, SculptMaterialParams> = {
  taba_paw: { recoverySec: 2.2, wobble: 0.16, bulgeFactor: 1.05, brushScale: 1.05 },
  crispy_berry: { recoverySec: 1.9, wobble: 0.14, bulgeFactor: 1.0, brushScale: 1.0 },
  slow_pudding: { recoverySec: 4.8, wobble: 0.0, bulgeFactor: 0.72, brushScale: 1.05 },
  boba_slime: { recoverySec: 3.5, wobble: 0.05, bulgeFactor: 1.0, brushScale: 1.15 },
  custom_bun: { recoverySec: 3.2, wobble: 0.08, bulgeFactor: 0.92, brushScale: 1.08 },
};

/**
 * Pure Headless Game Engine Orchestrator (zero DOM / Three.js dependencies).
 * Routes toys to two specialized, high-deformation engines:
 * - SculptClayEngine: 1:1 direct viscoplastic sculpting + multi-finger pinch bulge + slow-rise / hold-shape
 * - SlimeFluidField: 80x80 2.5D semi-Lagrangian fluid advection + heightfield grooves + galaxy dye swirl
 */
export class GameEngine {
  readonly bus = new EventBus();
  readonly sculpt = new SculptClayEngine();
  readonly slimeField = new SlimeFluidField();
  readonly shell: ShellSystem;
  readonly bubbles: BubbleSystem;
  readonly progress = new CraftProgressSystem();
  readonly accumulator = new FixedStepAccumulator(1 / 60, 4);

  selectedToyId: ToyId = 'taba_paw';
  tool: InteractionTool = 'knead';
  timeScale = 1.0;
  paused = false;
  sandboxMode = false;

  diy: DiyConfig = {
    colorId: 'sakura_pink',
    bagEnabled: true,
    shellEnabled: false,
    holdShape: false,
    addin: 'glitter',
    softnessBias: 0,
    customImageDataUrl: null,
  };

  settings: GameSettings = { ...DEFAULT_SETTINGS };

  telemetry: EngineTelemetry = {
    strainEnergy: 0,
    strainRate: 0,
    peakCompression: 0,
    isInteracting: false,
    activeFingerCount: 0,
    contactPos: { x: 0, y: 0.8, z: 0 },
    shatteredRatio: 0,
    remainingBubbles: 0,
    activeShards: 0,
  };

  private fingers = new Map<number, FingerContact>();
  private fingerListCache: FingerContact[] = [];
  private peakStretchThisDrag = 0;
  private strainEmitTimer = 0;

  constructor(options?: { sandboxMode?: boolean; seed?: number }) {
    this.sandboxMode = Boolean(options?.sandboxMode);
    const rng = options?.seed !== undefined ? mulberry32(options.seed) : Math.random;
    this.shell = new ShellSystem(rng);
    this.bubbles = new BubbleSystem(rng);

    this.bindInternalEvents();
    this.selectToy('taba_paw', false);
  }

  private bindInternalEvents(): void {
    this.bus.on('shell:shatter', () => {
      if (!this.sandboxMode) this.progress.recordShellShatter(this.bus);
    });
    this.bus.on('shell:perfect_shatter', ({ bonusCoins }) => {
      if (!this.sandboxMode) this.progress.recordPerfectShatter(bonusCoins, this.bus);
    });
    this.bus.on('bubble:pop', () => {
      if (!this.sandboxMode) this.progress.recordBubblePop(this.bus);
    });
  }

  setRng(seed: number): void {
    const rng = mulberry32(seed);
    this.shell.setRng(rng);
    this.bubbles.setRng(rng);
  }

  getCurrentToy(): ToyDefinition {
    return TOY_BY_ID[this.selectedToyId];
  }

  isSlimeFluidMode(): boolean {
    return this.selectedToyId === 'boba_slime';
  }

  getSculptPreset(): SculptMaterialParams {
    return SCULPT_PRESETS[this.selectedToyId];
  }

  getActiveFingers(): readonly FingerContact[] {
    return this.fingerListCache;
  }

  private rebuildFingerCache(): void {
    this.fingerListCache = Array.from(this.fingers.values());
  }

  /** Called by SquishyRenderer whenever a sculpted 3D mesh is built so physics drives its exact vertices */
  bindSculptMesh(restPositions: Float32Array, indices: Uint16Array | Uint32Array | null): void {
    this.sculpt.loadMesh(restPositions, indices, this.getSculptPreset());
    this.sculpt.holdShape = this.diy.holdShape;
    this.sculpt.setSoftnessBias(this.diy.softnessBias);
  }

  selectToy(toyId: ToyId, emit = true): void {
    const def = TOY_BY_ID[toyId];
    if (!def) return;
    this.selectedToyId = toyId;
    this.accumulator.reset();

    const defaultColorMap: Record<ToyId, string> = {
      taba_paw: 'sakura_pink',
      crispy_berry: 'berry_jam',
      slow_pudding: 'caramel_cheese',
      boba_slime: 'starry_soda',
      custom_bun: 'peach_jelly',
    };

    this.diy = {
      ...this.diy,
      colorId: defaultColorMap[toyId],
      bagEnabled: def.defaultBag,
      shellEnabled: def.defaultShell,
      addin: def.defaultAddin,
      softnessBias: 0,
    };

    // Load headless fallback mesh immediately (replaced by exact sculpted mesh when renderer attaches)
    const { x, y, z } = def.physics.bounds;
    const fallback = buildHeadlessEllipsoid(x, y, z);
    this.sculpt.loadMesh(fallback.pos, fallback.indices, this.getSculptPreset());
    this.sculpt.holdShape = this.diy.holdShape;
    this.sculpt.setSoftnessBias(this.diy.softnessBias);

    const glaze = GLAZE_BY_ID[this.diy.colorId];
    this.slimeField.holdShape = this.diy.holdShape;
    this.slimeField.reset(
      hexToRgb01(glaze ? glaze.baseColor : def.material.baseColor),
      hexToRgb01(glaze ? glaze.accentColor : def.material.accentColor),
    );

    this.shell.configure(def.defaultShell, glaze ? glaze.shellColor : def.shellColor);
    this.bubbles.configure(def.hasBubbles);
    this.clearAllFingers();

    if (emit) {
      this.bus.emit('toy:changed', { toyId });
      this.bus.emit('diy:changed', { diy: { ...this.diy } });
    }
  }

  updateDiy(patch: Partial<DiyConfig>): void {
    const prevShell = this.diy.shellEnabled;
    const prevColor = this.diy.colorId;
    this.diy = { ...this.diy, ...patch };
    this.sculpt.setSoftnessBias(this.diy.softnessBias);
    this.sculpt.holdShape = this.diy.holdShape;
    this.slimeField.holdShape = this.diy.holdShape;

    const glaze = GLAZE_BY_ID[this.diy.colorId];
    const toy = this.getCurrentToy();
    const shellColor = glaze ? glaze.shellColor : toy.shellColor;

    if (patch.colorId !== undefined && patch.colorId !== prevColor && this.isSlimeFluidMode()) {
      this.slimeField.reset(
        hexToRgb01(glaze ? glaze.baseColor : toy.material.baseColor),
        hexToRgb01(glaze ? glaze.accentColor : toy.material.accentColor),
      );
    }

    if (patch.shellEnabled !== undefined) {
      if (patch.shellEnabled && !prevShell) {
        this.shell.recoat(shellColor, this.bus);
      } else {
        this.shell.enabled = patch.shellEnabled;
      }
    } else if (patch.colorId !== undefined && this.shell.enabled) {
      this.shell.color = shellColor;
    }

    this.bus.emit('diy:changed', { diy: { ...this.diy } });
  }

  recoatShell(): void {
    const glaze = GLAZE_BY_ID[this.diy.colorId];
    const shellColor = glaze ? glaze.shellColor : this.getCurrentToy().shellColor;
    this.diy = { ...this.diy, shellEnabled: true };
    this.shell.recoat(shellColor, this.bus);
    this.bus.emit('diy:changed', { diy: { ...this.diy } });
    this.bus.emit('toast:show', { message: '已重新裹上亮晶晶的脆皮糖壳！', tone: 'info' });
  }

  resetToyPose(): void {
    this.accumulator.reset();
    this.sculpt.reset();
    const glaze = GLAZE_BY_ID[this.diy.colorId];
    const toy = this.getCurrentToy();
    this.slimeField.reset(
      hexToRgb01(glaze ? glaze.baseColor : toy.material.baseColor),
      hexToRgb01(glaze ? glaze.accentColor : toy.material.accentColor),
    );
    this.clearAllFingers();
    if (this.diy.shellEnabled) {
      this.shell.recoat(glaze ? glaze.shellColor : toy.shellColor, false);
    }
    if (toy.hasBubbles) {
      this.bubbles.reseed();
    }
    this.bus.emit('diy:changed', { diy: { ...this.diy } });
  }

  setTool(tool: InteractionTool): void {
    this.tool = tool;
    this.clearAllFingers();
    this.bus.emit('tool:changed', { tool });
  }

  updateSettings(patch: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...patch };
    if (patch.defaultTool) {
      this.setTool(patch.defaultTool);
    }
    this.bus.emit('settings:changed', { settings: { ...this.settings } });
  }

  clearAllFingers(): void {
    this.fingers.clear();
    this.fingerListCache = [];
    this.sculpt.clearAllGrabs();
    this.peakStretchThisDrag = 0;
  }

  beginFingerContact(
    fingerId: number,
    pos: Vec3,
    pushDir: Vec3,
    mode: 'knead' | 'stretch',
    pressure = 0.9,
    radius = 0.62,
  ): void {
    if (this.tool === 'orbit') return;
    if (!this.fingers.has(fingerId) && this.fingers.size >= MAX_FINGERS) return;

    const contact: FingerContact = {
      id: fingerId,
      mode,
      pos: { ...pos },
      pushDir: { ...pushDir },
      vel: { x: 0, y: 0, z: 0 },
      radius,
      pressure,
    };
    this.fingers.set(fingerId, contact);
    this.rebuildFingerCache();

    if (this.isSlimeFluidMode()) {
      this.slimeField.applyPoke(pos, 0.36 * pressure);
      this.bus.emit('squish:poke', {
        intensity: pressure,
        pos: { ...pos },
        audioProfile: 'slime',
        bagEnabled: false,
        shellIntact: 0,
      });
    } else if (mode === 'stretch') {
      this.sculpt.beginStretchGrab(fingerId, pos, radius * 1.75);
      this.bus.emit('squish:poke', {
        intensity: pressure * 0.75,
        pos: { ...pos },
        audioProfile: this.getCurrentToy().audioProfile,
        bagEnabled: this.diy.bagEnabled,
        shellIntact: this.shell.getIntactRatio(),
      });
    } else {
      const shellIntact = this.shell.getIntactRatio();
      // Immediate crisp finger dent on touch-down so first frame already feels deeply squishy!
      if (shellIntact < 0.4) {
        this.sculpt.applyPoke(pos, pushDir, 0.28 * pressure, radius * 1.15);
      }
      this.bus.emit('squish:poke', {
        intensity: pressure,
        pos: { ...pos },
        audioProfile: this.getCurrentToy().audioProfile,
        bagEnabled: this.diy.bagEnabled,
        shellIntact,
      });
    }
  }

  moveFingerContact(
    fingerId: number,
    pos: Vec3,
    pushDir: Vec3,
    vel: Vec3,
    pressure = 0.9,
    modeOverride?: 'knead' | 'stretch',
  ): void {
    const existing = this.fingers.get(fingerId);
    if (!existing) return;
    existing.pos.x = pos.x;
    existing.pos.y = pos.y;
    existing.pos.z = pos.z;
    existing.pushDir.x = pushDir.x;
    existing.pushDir.y = pushDir.y;
    existing.pushDir.z = pushDir.z;
    existing.vel.x = vel.x;
    existing.vel.y = vel.y;
    existing.vel.z = vel.z;
    existing.pressure = pressure;
    if (modeOverride && modeOverride !== existing.mode) {
      existing.mode = modeOverride;
      if (modeOverride === 'stretch') {
        this.sculpt.beginStretchGrab(fingerId, pos, existing.radius * 1.75);
      } else {
        this.sculpt.endStretchGrab(fingerId);
      }
    }
  }

  endFingerContact(fingerId: number): void {
    const existing = this.fingers.get(fingerId);
    if (!existing) return;
    const wasStretch = existing.mode === 'stretch';
    const releasePos = { ...existing.pos };
    this.fingers.delete(fingerId);
    this.sculpt.endStretchGrab(fingerId);
    this.rebuildFingerCache();

    if (this.fingers.size === 0) {
      const toy = this.getCurrentToy();
      if (wasStretch && this.peakStretchThisDrag > 0.35 && !this.sandboxMode) {
        this.progress.recordStretchPull(this.bus);
      }
      // Always emit tactile release sound (sticky peel on silicone/slime, airy sigh on foam!)
      this.bus.emit('squish:release', {
        stretchAmount: Math.min(1.5, Math.max(0.28, this.peakStretchThisDrag)),
        pos: releasePos,
        audioProfile: toy.audioProfile,
        bagEnabled: this.diy.bagEnabled && !this.isSlimeFluidMode(),
      });
      this.peakStretchThisDrag = 0;
    }
  }

  beginPointerInteraction(pos: Vec3, pushDir: Vec3, pressure = 0.9): void {
    const mode = this.tool === 'stretch' ? 'stretch' : 'knead';
    this.beginFingerContact(0, pos, pushDir, mode, pressure);
  }

  movePointerInteraction(pos: Vec3, pushDir: Vec3, vel: Vec3, pressure = 0.9): void {
    this.moveFingerContact(0, pos, pushDir, vel, pressure);
  }

  endPointerInteraction(): void {
    this.endFingerContact(0);
  }

  pokeCenter(strength = 0.45): void {
    const toy = this.getCurrentToy();
    const p: Vec3 = { x: 0, y: toy.physics.bounds.y * 1.45, z: 0 };
    const dir: Vec3 = { x: 0, y: -1, z: 0 };
    if (this.isSlimeFluidMode()) {
      this.slimeField.applyPoke(p, Math.min(0.75, strength));
    } else {
      this.sculpt.applyPoke(p, dir, Math.min(0.65, strength), 0.78);
    }
    this.bus.emit('squish:poke', {
      intensity: Math.min(1, strength),
      pos: p,
      audioProfile: toy.audioProfile,
      bagEnabled: this.diy.bagEnabled && !this.isSlimeFluidMode(),
      shellIntact: this.shell.getIntactRatio(),
    });
  }

  update(frameDtSec: number): number {
    if (this.paused) return 0;
    const scaledDt = frameDtSec * this.timeScale;
    return this.accumulator.advance(scaledDt, (dt) => this.stepFixed(dt));
  }

  stepFixed(dt: number): void {
    const toy = this.getCurrentToy();
    const shellRigidity = this.shell.getIntactRatio();

    let strainEnergy = 0;
    let strainRate = 0;
    let peakCompression = 0;
    let contactPos: Vec3 = { x: 0, y: toy.physics.bounds.y * 0.9, z: 0 };

    if (this.isSlimeFluidMode()) {
      const m = this.slimeField.step(dt, this.fingerListCache);
      strainEnergy = m.strainEnergy;
      strainRate = m.strainRate;
      peakCompression = m.peakCompression;
      contactPos = m.contactPos;
    } else {
      const m = this.sculpt.step(dt, this.fingerListCache, shellRigidity);
      strainEnergy = m.strainEnergy;
      strainRate = m.strainRate;
      peakCompression = m.peakCompression;
      contactPos = m.contactPos;
      if (m.stretchAmount > this.peakStretchThisDrag) {
        this.peakStretchThisDrag = m.stretchAmount;
      }
    }

    const toyCenter: Vec3 = { x: 0, y: toy.physics.bounds.y * 0.9, z: 0 };

    if (this.fingerListCache.length > 0 && peakCompression > 0.05) {
      for (let i = 0; i < this.fingerListCache.length; i++) {
        const f = this.fingerListCache[i];
        this.shell.applyPressure(
          f.pos,
          toyCenter,
          Math.max(peakCompression, f.pressure * 0.78),
          dt,
          this.bus,
        );
      }
    }
    this.shell.stepShards(dt);

    this.bubbles.step(
      dt,
      this.isSlimeFluidMode() ? this.slimeField : null,
      this.fingerListCache,
      peakCompression,
      this.bus,
    );

    this.progress.tick(dt);
    if (!this.sandboxMode && this.fingerListCache.length > 0 && strainEnergy > 0.05) {
      const multiBoost = 1 + (this.fingerListCache.length - 1) * 0.35;
      this.progress.recordSquish(
        dt,
        this.selectedToyId,
        this.diy.bagEnabled,
        strainEnergy * multiBoost,
        this.bus,
      );
    }

    this.strainEmitTimer -= dt;
    if (this.strainEmitTimer <= 0) {
      this.strainEmitTimer = 1 / 30;
      this.bus.emit('squish:strain', {
        strainEnergy,
        strainRate,
        pos: contactPos,
        bagEnabled: this.diy.bagEnabled && !this.isSlimeFluidMode(),
        audioProfile: toy.audioProfile,
        addin: this.diy.addin,
        shellIntact: shellRigidity,
        isInteracting: this.fingerListCache.length > 0,
      });
    }

    this.telemetry = {
      strainEnergy,
      strainRate,
      peakCompression,
      isInteracting: this.fingerListCache.length > 0,
      activeFingerCount: this.fingerListCache.length,
      contactPos,
      shatteredRatio: this.shell.getShatteredRatio(),
      remainingBubbles: this.bubbles.getRemainingCount(),
      activeShards: this.shell.getActiveShardCount(),
    };
  }

  exportSave(): SaveDataV1 {
    return {
      schemaVersion: 1,
      coins: this.progress.coins,
      zenPoints: Math.floor(this.progress.zenPoints),
      zenLevel: this.progress.zenLevel,
      unlockedToyIds: ['taba_paw', 'crispy_berry', 'slow_pudding', 'boba_slime', 'custom_bun'],
      stats: { ...this.progress.stats },
      completedOrderIds: [...this.progress.completedOrderIds],
      activeOrderIndex: this.progress.activeOrderIndex,
      selectedToyId: this.selectedToyId,
      diy: {
        colorId: this.diy.colorId,
        bagEnabled: this.diy.bagEnabled,
        shellEnabled: this.diy.shellEnabled,
        holdShape: this.diy.holdShape,
        addin: this.diy.addin,
        softnessBias: this.diy.softnessBias,
      },
      settings: { ...this.settings },
    };
  }

  hydrateSave(save: SaveDataV1): void {
    this.progress.hydrate(save);
    this.settings = { ...DEFAULT_SETTINGS, ...save.settings };
    this.tool = this.settings.defaultTool;
    this.selectToy(save.selectedToyId, false);
    this.updateDiy(save.diy);
    this.bus.emit('settings:changed', { settings: { ...this.settings } });
    this.bus.emit('order:updated', {
      order: { ...this.progress.activeOrder },
      def: this.progress.getCurrentOrderDef(),
    });
    this.bus.emit('zen:updated', {
      zenPoints: Math.floor(this.progress.zenPoints),
      zenLevel: this.progress.zenLevel,
      coins: this.progress.coins,
    });
  }
}
