import { SeededRng } from '@rgc/game-kit/core';
import {
  DEFAULT_SETTINGS, defaultRecipe, GLAZE_BY_ID, resolveMaterial, resolvePhysics,
  savedRecipe, SHELL_BY_ID, TOY_BY_ID,
} from './data/toys';
import { EventBus } from './EventBus';
import { FixedStepAccumulator } from './FixedStepAccumulator';
import { advanceContacts, dominantContact, extension, moveContact } from './physics/ContactDynamics';
import { ellipsoid, type Indices } from './physics/mesh';
import { SlimeFluidField } from './physics/SlimeFluidField';
import { SoftBodySculptEngine } from './physics/SoftBodySculptEngine';
import { migrateSaveData, normalizeAmbientVolume } from './SaveData';
import { AdRewardSystem } from './systems/AdRewardSystem';
import { BagContactSystem } from './systems/BagContactSystem';
import { BubbleSystem } from './systems/BubbleSystem';
import { CraftWorkshopSystem } from './systems/CraftWorkshopSystem';
import { CustomerOrderSystem } from './systems/CustomerOrderSystem';
import { EconomySystem, localDayKey, recipeKeys } from './systems/EconomySystem';
import { ProgressSystem } from './systems/ProgressSystem';
import { ShellSystem } from './systems/ShellSystem';
import type {
  AddinKind, AdPlacement, CraftStep, DiyRecipe, EngineTelemetry, FingerContact, GameSettings, InteractionTool,
  SaveDataV3, SavedRecipe, ShowcaseCreation, StampPatternId, ToyId, TutorialFlags, UnlockCategory, UnlockKey, Vec3,
  VisualProfileId,
} from './types';

export { DEFAULT_SETTINGS };

const DOWN = { x: 0, y: -1, z: 0 };
const finite = (p: Vec3) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
const limit = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));

function idleTelemetry(): EngineTelemetry {
  return { fingerSpeed: 0, strainEnergy: 0, strainRate: 0, peakCompression: 0, isInteracting: false,
    activeFingerCount: 0, contactPos: { x: 0, y: 0, z: 0 }, shatteredRatio: 0,
    remainingBubbles: 0, activeShards: 0, wobbleEnergy: 0 };
}

export class GameEngine {
  readonly bus = new EventBus();
  readonly sculpt = new SoftBodySculptEngine();
  readonly slimeField: SlimeFluidField;
  readonly shell: ShellSystem;
  readonly bubbles = new BubbleSystem();
  readonly workshop: CraftWorkshopSystem;
  readonly progress = new ProgressSystem(this.bus);
  readonly economy = new EconomySystem(this.bus);
  readonly customerOrders: CustomerOrderSystem;
  readonly adRewards: AdRewardSystem;
  tutorial: TutorialFlags = { shellHintSeen: false, gestureHintSeen: false };
  currentToySquishSec = 0;
  readonly accumulator = new FixedStepAccumulator();

  recipe = defaultRecipe('taba_paw');
  settings = { ...DEFAULT_SETTINGS };
  tool: InteractionTool = this.settings.defaultTool;
  stampPattern: StampPatternId = 'paw';
  telemetry = idleTelemetry();
  paused = false;
  private sandbox: boolean;
  private readonly now: () => number;
  private readonly boxRng: SeededRng;
  private timeSec = 0;
  private contacts = new Map<number, FingerContact>();
  private fingers: FingerContact[] = [];
  private readonly bag = new BagContactSystem();

  constructor(options: { seed?: number; sandboxMode?: boolean; now?: () => number; slimeGridSize?: number } = {}) {
    this.slimeField = new SlimeFluidField(options.slimeGridSize ?? 96);
    this.sandbox = options.sandboxMode ?? false;
    const seed = options.seed ?? 17;
    const rng = new SeededRng(seed), orders = new SeededRng(`orders:${seed}`);
    this.boxRng = new SeededRng(`boxes:${seed}`);
    this.now = options.now ?? Date.now;
    this.shell = new ShellSystem(() => rng.next());
    this.workshop = new CraftWorkshopSystem(this.bus, options.now ?? (() => Math.round(this.timeSec * 1000)));
    this.customerOrders = new CustomerOrderSystem(this.bus, this.economy, orders, this.now);
    this.adRewards = new AdRewardSystem(this.bus, this.now);
    this.bus.on('gacha:drawn', ({ bonusCoins, bonusZen }) => this.progress.grantReward(bonusCoins, bonusZen));
    this.bus.on('customer:delivered', ({ result }) => {
      if (!result.accepted) return;
      this.currentToySquishSec = 0;
      if (!this.sandboxMode) this.progress.grantReward(result.rewardCoins, result.rewardZen);
    });
    this.bus.on('shell:shatter', () => { if (!this.sandboxMode) this.progress.recordShellShatter(this.selectedToyId); });
    this.bus.on('shell:perfect_shatter', ({ bonusCoins }) => { if (!this.sandboxMode) this.progress.recordPerfectShatter(bonusCoins); });
    this.bus.on('bubble:pop', () => { if (!this.sandboxMode) this.progress.recordBubblePop(this.selectedToyId); });
    this.bus.on('craft:completed', ({ creation }) => { if (!this.sandboxMode) this.progress.recordCraft(creation.recipe.toyId); });
    this.replaceRecipe(this.recipe);
  }

  get sandboxMode() { return this.sandbox; }
  set sandboxMode(enabled: boolean) {
    this.sandbox = enabled;
    if (enabled) return;
    if (!this.economy.canUseRecipe(this.recipe, false)) this.selectToy('taba_paw');
    this.updateSettings({}); // Revalidate studio previews against permanent ownership.
  }
  get selectedToyId() { return this.recipe.toyId; }
  get mode() { return this.workshop.mode; }
  get craftStep() { return this.workshop.step; }
  get showcase() { return this.workshop.showcase; }
  getCurrentToy() { return TOY_BY_ID[this.selectedToyId]; }
  getMaterialPreset() { return resolveMaterial(this.recipe); }
  getSculptPreset() { return resolvePhysics(this.recipe); }
  isSlimeFluidMode() { return this.selectedToyId === 'galaxy_slime'; }
  getActiveFingers(): readonly FingerContact[] { return this.fingers; }

  bindSculptMesh(restPositions: Float32Array, indices: Indices): void {
    this.clearAllFingers();
    this.sculpt.loadMesh(restPositions, indices, this.getSculptPreset());
    this.sculpt.holdShape = this.recipe.holdShape;
  }

  private replaceRecipe(recipe: DiyRecipe): void {
    this.currentToySquishSec = 0;
    this.workshop.resetPourVisual();
    this.recipe = recipe;
    this.shell.bounds = this.getCurrentToy().bounds;
    const mesh = ellipsoid(this.getCurrentToy().bounds);
    this.bindSculptMesh(mesh.positions, mesh.indices);
    this.configureMaterial();
    this.resetShape();
    this.bus.emit('toy:changed', { toyId: recipe.toyId, bagEnabled: recipe.bagEnabled });
    this.publishRecipe();
  }

  private configureMaterial(): void {
    this.sculpt.setParams(this.getSculptPreset());
    this.sculpt.holdShape = this.slimeField.holdShape = this.recipe.holdShape;
    this.slimeField.softnessBias = this.recipe.softnessBias;
  }

  private publishRecipe(): void {
    this.bus.emit('diy:updated', { recipe: { ...this.recipe } });
  }

  applySharedRecipe(recipe: SavedRecipe): { isTrial: boolean; lockedNames: string[] } {
    this.exitCraftMode();
    this.workshop.detach();
    const lockedNames = this.economy.setTrialKeys(recipeKeys(recipe));
    this.replaceRecipe({ ...recipe, customImageDataUrl: null });
    return { isTrial: lockedNames.length > 0, lockedNames };
  }

  selectToy(toyId: ToyId): boolean {
    if (!this.economy.canUse('toy', toyId, this.sandboxMode)) return false;
    if (toyId !== this.selectedToyId) { this.economy.clearTrial(); this.adRewards.cancelTrial(); }
    this.workshop.detach();
    this.replaceRecipe(defaultRecipe(toyId));
    return true;
  }

  updateRecipe(patch: Partial<DiyRecipe>): void {
    const before = this.recipe;
    const after = this.economy.resolveRecipePatch(before, patch, this.sandboxMode);
    if ((Object.keys(patch) as (keyof DiyRecipe)[]).every(key => before[key] === after[key])) return;
    if (before.toyId !== after.toyId) {
      this.adRewards.cancelTrial();
      this.replaceRecipe(after);
    } else {
      this.recipe = after;
      if (before.bagEnabled !== after.bagEnabled) this.bag.reset();
      this.configureMaterial();
      if (before.paletteId !== after.paletteId && this.isSlimeFluidMode()) this.resetSlime();
      if (before.shellEnabled !== after.shellEnabled || before.shellStyle !== after.shellStyle) {
        this.shell.configure(after.shellEnabled, SHELL_BY_ID[after.shellStyle],
          before.shellEnabled || after.shellEnabled ? this.bus : undefined);
      }
      this.publishRecipe();
    }
    this.workshop.recipeChanged(before, after);
  }

  private resetSlime(): void {
    const palette = GLAZE_BY_ID[this.recipe.paletteId];
    this.slimeField.setPalette(palette.baseColor, palette.accentColor, palette.sssColor);
  }

  resetShape(): void {
    this.clearAllFingers();
    this.accumulator.reset();
    this.sculpt.reset();
    if (this.isSlimeFluidMode()) this.resetSlime();
    const toy = this.getCurrentToy();
    this.bubbles.configure(toy.hasBubbles, toy.bounds);
    this.telemetry = { ...idleTelemetry(), remainingBubbles: this.bubbles.getRemainingCount() };
    const { shellEnabled, shellStyle } = this.recipe;
    this.shell.configure(shellEnabled, SHELL_BY_ID[shellStyle], shellEnabled ? this.bus : undefined);
  }

  recoatShell(): void {
    this.recipe = { ...this.recipe, shellEnabled: true };
    this.shell.reset(SHELL_BY_ID[this.recipe.shellStyle], this.bus);
    this.publishRecipe();
  }

  triggerFreezeSpray(): boolean {
    if (this.isSlimeFluidMode()) return false;
    if (!this.recipe.shellEnabled) this.workshop.detach();
    this.recoatShell();
    this.shell.frozen = true;
    const { styleId, color } = this.shell;
    this.bus.emit('tool:freeze_spray', { styleId, color });
    this.bus.emit('craft:glaze_coat', { styleId, freezeSpray: true });
    return true;
  }

  enterCraftMode(): void { this.clearAllFingers(); this.workshop.enterCraftMode(); }
  exitCraftMode(): void { this.clearAllFingers(); this.workshop.exitCraftMode(); }
  setCraftStep(step: CraftStep): void { this.workshop.setCraftStep(step); }
  beginCraftPour(): void { this.workshop.beginPour(this.recipe.paletteId); }
  endCraftPour(): void { this.workshop.endPour(this.recipe.paletteId); }
  setCraftBagSeal(progress: number): void { this.workshop.setBagSealProgress(progress); }
  completeCraftToShowcase(name?: string, thumbnail?: string | null): ShowcaseCreation | null {
    return this.workshop.complete(this.recipe, name, thumbnail);
  }
  saveCurrentToShowcase(name?: string, thumbnail?: string | null): ShowcaseCreation {
    return this.workshop.add(this.recipe, name, thumbnail);
  }

  loadShowcaseCreation(id: string): boolean {
    const recipe = this.workshop.load(id, r => r.toyId === this.selectedToyId || this.sandboxMode
      ? this.economy.canUseRecipe(r, this.sandboxMode) : this.economy.ownsRecipe(r));
    if (!recipe) return false;
    if (recipe.toyId !== this.selectedToyId) this.economy.clearTrial();
    this.exitCraftMode();
    this.replaceRecipe(recipe);
    return true;
  }

  renameShowcaseCreation(id: string, name: string): boolean { return this.workshop.rename(id, name); }
  deleteShowcaseCreation(id: string): boolean { return this.workshop.delete(id); }

  setTool(tool: InteractionTool): void { this.clearAllFingers(); this.tool = tool; this.bus.emit('tool:changed', { tool }); }
  setStampPattern(pattern: StampPatternId): void { this.stampPattern = pattern; this.bus.emit('stamp:changed', { pattern }); }

  updateSettings(patch: Partial<GameSettings>): void {
    const { visualProfile: previous, dishSkin } = this.settings;
    this.settings = { ...this.settings, ...patch };
    this.settings.ambientVolume = normalizeAmbientVolume(this.settings.ambientVolume);
    if (!this.economy.canUse('theme', this.settings.visualProfile, this.sandboxMode)) {
      this.settings.visualProfile = this.economy.isUnlocked('theme', previous) ? previous : DEFAULT_SETTINGS.visualProfile;
    }
    if (!this.economy.canUse('dish', this.settings.dishSkin, this.sandboxMode)) {
      this.settings.dishSkin = this.economy.isUnlocked('dish', dishSkin) ? dishSkin : DEFAULT_SETTINGS.dishSkin;
    }
    if (patch.defaultTool) this.setTool(patch.defaultTool);
    if (previous !== this.settings.visualProfile) {
      this.bus.emit('profile:changed', { profile: this.settings.visualProfile });
    }
    if (dishSkin !== this.settings.dishSkin) this.bus.emit('dish:changed', { dishSkin: this.settings.dishSkin });
    this.bus.emit('settings:changed', { settings: { ...this.settings } });
  }

  private sound(pos: Vec3, surface = pos) {
    return { pos: { ...pos }, bagEnabled: this.recipe.bagEnabled,
      audioProfile: this.getCurrentToy().audioProfile, shellIntact: this.shell.localRigidity(surface) };
  }

  private tagContact(f: FingerContact): void {
    f.tool = this.tool === 'spoon' || this.tool === 'stamp' ? this.tool : f.mode;
    f.stampPattern = this.stampPattern;
  }

  private tap(pos: Vec3, pressure: number, tool?: FingerContact['tool']) {
    const audioProfile = this.getCurrentToy().audioProfile;
    if (tool === 'spoon') {
      const onShell = this.shell.tapIntact(pos, pressure * 1.35, this.bus);
      const onSlime = !onShell && this.isSlimeFluidMode();
      if (!onShell && !onSlime) this.sculpt.jiggleImpulse(pos, Math.min(1, .55 + pressure * .4));
      this.bus.emit('tool:spoon_hit', { pos: { ...pos }, intensity: pressure, onShell, onSlime, audioProfile });
      return;
    }
    if (tool === 'stamp' && !this.isSlimeFluidMode()) {
      this.bus.emit('tool:stamp_press', { pos: { ...pos }, pattern: this.stampPattern, intensity: pressure, audioProfile });
      return;
    }
    const tap = this.shell.tapSurface(pos, pressure, this.bus);
    this.bus.emit('squish:impulse', { ...this.sound(pos), ...tap });
  }

  private startPull(f: FingerContact): void {
    f.anchor = { ...f.pos };
    f.peakPull = 0;
    if (!this.isSlimeFluidMode()) this.sculpt.beginStretchGrab(f.id, f.pos, f.radius);
  }

  beginFingerContact(id: number, pos: Vec3, pushDir: Vec3,
    mode: FingerContact['mode'] = this.tool === 'stretch' ? 'stretch' : 'knead',
    pressure = .9, radius = .62): void {
    if (this.tool === 'orbit' || this.contacts.size >= 5 || this.contacts.has(id)) return;
    if (!finite(pos) || !finite(pushDir) || !Number.isFinite(pressure) || !Number.isFinite(radius)) return;
    const f: FingerContact = { id, mode, pos: { ...pos }, pushDir: { ...pushDir }, vel: { x: 0, y: 0, z: 0 },
      radius: limit(radius, .04, 2), pressure: limit(pressure), holdSec: 0, shear: { x: 0, z: 0 } };
    this.tagContact(f);
    this.contacts.set(id, f);
    this.fingers = Array.from(this.contacts.values());
    if (mode === 'stretch') this.startPull(f);
    if (this.contacts.size === 1 && !this.sandboxMode) this.workshop.recordSquish();
    this.tap(pos, f.pressure, f.tool);
  }

  moveFingerContact(id: number, pos: Vec3, pushDir: Vec3, vel: Vec3, pressure = .9,
    mode?: FingerContact['mode']): void {
    if (!finite(pos) || !finite(pushDir) || !finite(vel) || !Number.isFinite(pressure)) return;
    const f = this.contacts.get(id);
    if (!f) return;
    if (mode && f.mode !== mode) {
      f.mode = mode;
      f.holdSec = 0;
      f.shear = { x: 0, z: 0 };
      f.anchor = undefined;
      if (mode === 'stretch') this.startPull(f);
      else this.sculpt.endStretchGrab(id);
    }
    this.tagContact(f);
    moveContact(f, pos, pushDir, vel, limit(pressure));
  }

  endFingerContact(id: number): void {
    const f = this.contacts.get(id);
    if (!f) return;
    this.contacts.delete(id);
    this.fingers = Array.from(this.contacts.values());
    this.bag.release(id);
    this.sculpt.endStretchGrab(id);
    const stretchAmount = extension(f);
    if (!this.sandboxMode && f.anchor && (f.peakPull ?? 0) > .35) this.progress.recordStretchPull(this.selectedToyId);
    const partial = this.fingers.length > 0;
    if (!partial || (stretchAmount > .13 && !this.recipe.holdShape)) {
      const wobbleEnergy = this.recipe.holdShape ? 0 : this.telemetry.strainEnergy * this.getSculptPreset().wobbleAmp;
      this.bus.emit('squish:release_wobble', { ...this.sound(f.pos, f.anchor), stretchAmount, wobbleEnergy, partial,
        compression: f.holdSec && !this.recipe.holdShape ? this.telemetry.peakCompression : 0, holdSec: f.holdSec,
        slowRise: this.recipe.finish === 'memory_foam' });
    }
  }

  clearAllFingers(): void {
    for (const f of this.fingers) this.sculpt.endStretchGrab(f.id);
    this.contacts.clear();
    this.bag.reset();
    this.fingers = [];
  }

  pokeCenter(strength = .55): void {
    const pos = { x: 0, y: this.getCurrentToy().bounds.y * 2, z: 0 };
    const intensity = limit(strength);
    if (this.isSlimeFluidMode()) this.slimeField.applyPoke(pos, intensity);
    else this.sculpt.poke(pos, DOWN, intensity);
    if (!this.sandboxMode) this.workshop.recordSquish();
    this.tap(pos, intensity);
  }

  update(frameDt: number): number { return this.paused ? 0 : this.accumulator.advance(frameDt, dt => this.stepFixed(dt)); }
  stepFixed(dt = this.accumulator.fixedDt): void { this.step(dt); }

  step(dt: number): void {
    this.timeSec += dt;
    const expired = this.adRewards.stepTrial(dt);
    if (expired) {
      this.economy.clearTrial();
      this.replaceRecipe({ ...expired, customImageDataUrl: null });
    }
    if (this.workshop.stepPour(dt, this.recipe.paletteId)) {
      this.sculpt.jiggleImpulse({ x: 0, y: .7, z: 0 }, .42);
    }
    const fluid = this.isSlimeFluidMode() ? this.slimeField : null;
    const fingers = this.fingers;
    advanceContacts(fingers, dt, this.getCurrentToy().physics.plasticity);
    this.shell.step(dt, this.bus);
    const { fingerSpeed, effectiveFingers } = this.shell.stepContacts(fingers, !!fluid, dt, this.bus);
    const metrics = fluid ? fluid.step(dt, effectiveFingers) : this.sculpt.step(dt, effectiveFingers, this.timeSec);
    const { peakCompression, strainEnergy, strainRate, wobbleEnergy } = metrics;
    const lead = dominantContact(effectiveFingers);
    const contactPos = lead ? { ...lead.pos } : metrics.contactPos;
    this.bubbles.step(dt, fluid, effectiveFingers, peakCompression, this.bus);
    this.telemetry = {
      fingerSpeed, strainEnergy, strainRate, peakCompression, contactPos, wobbleEnergy,
      isInteracting: fingers.length > 0, activeFingerCount: fingers.length,
      shatteredRatio: this.shell.getShatteredRatio(), remainingBubbles: this.bubbles.getRemainingCount(),
      activeShards: this.shell.getActiveShardCount(),
    };
    if (this.recipe.bagEnabled) this.bag.step(effectiveFingers, strainEnergy, dt, this.bus);
    if (fingers.length && strainEnergy > .01) {
      this.currentToySquishSec += dt;
      const kneading = fingers.some(f => f.mode === 'knead' && f.pressure > .05);
      if (!this.sandboxMode) this.progress.recordSquish(dt, this.recipe, strainEnergy, kneading);
    }
    this.bus.emit('squish:strain', { ...this.telemetry, ...this.sound(contactPos, lead?.anchor), addin: this.recipe.addin,
      tension: lead ? limit(extension(lead) * (lead.grip ?? 1)) : 0 });
  }

  setAdExclusiveMode(enabled: boolean): void {
    this.economy.adExclusiveEnabled = enabled;
  }

  buyShopItem(category: UnlockCategory, id: string) {
    return this.economy.buyItem(category, id, this.progress.coins, cost => this.progress.spendCoins(cost));
  }
  drawBlindBox() { return this.economy.drawBlindBox(this.progress.coins, cost => this.progress.spendCoins(cost), () => this.boxRng.next()); }
  drawFreeBlindBox() {
    const res = this.economy.drawFreeBlindBox(() => this.boxRng.next());
    if (res.bonusCoins > 0) this.progress.grantCoins(res.bonusCoins);
    if (res.bonusZen > 0) this.progress.addZen(res.bonusZen);
    return res;
  }
  private todayKey() { return localDayKey(this.now()); }
  getDailyState() { return this.economy.getDailyState(this.todayKey()); }
  claimDailyCheckIn(todayKey = this.todayKey(), mult = 1) { return this.economy.claimDailyReward(todayKey, c => this.progress.grantCoins(c), z => this.progress.addZen(z), mult); }
  deliverCustomerOrder() { return this.customerOrders.evaluateDelivery(this.recipe, this.currentToySquishSec, this.shell.getShatteredCount()); }
  skipCustomerOrder() { return this.customerOrders.skipOrder(); }
  markTutorialSeen(flag: keyof TutorialFlags): void { if (!this.tutorial[flag]) { this.tutorial[flag] = true; this.bus.emit('tutorial:updated', { tutorial: { ...this.tutorial } }); } }

  claimAdReward(requestId: string, placement: AdPlacement, opts: { itemKey?: UnlockKey; orderId?: string } = {}): boolean {
    const itemUnlocked = opts.itemKey ? this.economy.unlockedKeys.has(opts.itemKey) : false;
    const res = this.adRewards.claim(requestId, placement, {
      coins: this.progress.coins, itemKey: opts.itemKey, itemUnlocked, orderId: opts.orderId,
      canClaimDaily: this.getDailyState().canClaimToday, hasBlindBoxPrizes: this.economy.hasBlindBoxPrizes,
    });
    if (!res.ok) return false;
    if (res.coins > 0) this.progress.grantCoins(res.coins);
    if (placement === 'daily_double') return this.claimDailyCheckIn(this.todayKey(), 2);
    if (placement === 'gacha_free') { this.drawFreeBlindBox(); return true; }
    if (placement === 'recipe_trial' && opts.itemKey && res.unlockedItemKey) {
      this.economy.unlockFree(res.unlockedItemKey);
      this.adRewards.cancelTrial();
      const [cat, id] = res.unlockedItemKey.split(':') as [UnlockCategory, string];
      if (cat === 'theme') {
        this.updateSettings({ visualProfile: id as VisualProfileId });
      } else {
        this.exitCraftMode();
        if (cat === 'toy') this.selectToy(id as ToyId);
        else this.updateRecipe(cat === 'palette' ? { paletteId: id } : { addin: id as AddinKind });
      }
    }
    return true;
  }

  hydrateSave(raw: unknown): void {
    const save = migrateSaveData(raw);
    this.exitCraftMode();
    this.economy.hydrate(save.unlockedKeys, save.daily);
    this.adRewards.hydrate(save.ads);
    this.customerOrders.hydrate(save);
    this.tutorial = save.tutorial;
    this.bus.emit('tutorial:updated', { tutorial: { ...this.tutorial } });
    this.workshop.hydrate(save.showcase);
    this.progress.hydrate(save);
    this.updateSettings(save.settings);
    this.replaceRecipe(this.economy.canUseRecipe(save.activeRecipe, this.sandboxMode)
      ? { ...save.activeRecipe, customImageDataUrl: null } : defaultRecipe('taba_paw'));
  }

  exportSave(): SaveDataV3 {
    const p = this.progress, ads = this.adRewards.exportState();
    const activeRecipe = savedRecipe(this.economy.ownsRecipe(this.recipe) ? this.recipe : defaultRecipe('taba_paw'));
    return { schemaVersion: 3, coins: p.coins, zenPoints: p.zenPoints, zenLevel: p.zenLevel,
      unlockedKeys: [...this.economy.unlockedKeys], daily: { ...this.economy.daily },
      ...this.customerOrders.exportState(), tutorial: { ...this.tutorial }, ...(ads ? { ads } : {}),
      stats: { ...p.stats }, completedOrderIds: [...p.completedOrderIds], activeOrderIndex: p.activeOrderIndex,
      activeOrderProgress: p.activeOrder.completed ? 0 : p.activeOrder.progress,
      activeRecipe, showcase: this.showcase, settings: { ...this.settings } };
  }
}
