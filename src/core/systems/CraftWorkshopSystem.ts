import { savedRecipe, TOY_BY_ID } from '../data/toys';
import { EventBus } from '../EventBus';
import type { CraftStep, DiyRecipe, SavedRecipe, ShowcaseCreation, StudioMode } from '../types';

export const SHOWCASE_LIMIT = 24;

function clone(item: ShowcaseCreation): ShowcaseCreation {
  return { ...item, recipe: { ...item.recipe } };
}

export class CraftWorkshopSystem {
  mode: StudioMode = 'play';
  step: CraftStep = 'mold';
  pourProgress = 1;
  pouring = false;
  bagSealProgress = 1;
  private creations: ShowcaseCreation[] = [];
  private lastCreatedAt = 0;
  private currentId: string | null = null;

  // The default clock is logical. Hosts can supply epoch milliseconds.
  constructor(private readonly bus = new EventBus(), private readonly now = () => 0) {}

  get showcase(): ShowcaseCreation[] {
    return this.creations.map(clone);
  }

  hydrate(items: readonly ShowcaseCreation[]): void {
    this.creations = items.slice(0, SHOWCASE_LIMIT).map(clone);
    this.lastCreatedAt = Math.max(0, ...this.creations.map(item => item.createdAt));
    this.detach();
    this.publish();
  }

  enterCraftMode(): void {
    this.resetPourVisual();
    this.bagSealProgress = 1;
    this.mode = 'craft';
    this.bus.emit('mode:changed', { mode: this.mode });
    this.setCraftStep('mold');
  }

  exitCraftMode(): void {
    this.resetPourVisual();
    if (this.mode === 'play') return;
    this.mode = 'play';
    this.bus.emit('mode:changed', { mode: this.mode });
  }

  setCraftStep(step: CraftStep): void {
    if (this.mode !== 'craft') return;
    this.step = step;
    this.bus.emit('craft:step_changed', { step });
  }

  private publishPour(paletteId: string, completed = false): void {
    this.bus.emit('craft:pour_state', {
      active: this.pouring, progress: this.pourProgress, completed, paletteId,
    });
  }

  beginPour(paletteId: string): void {
    if (this.pourProgress >= .99) this.pourProgress = .04;
    this.pouring = true;
    this.publishPour(paletteId);
    this.bus.emit('craft:pour_fx', { paletteId });
  }

  stepPour(dt: number, paletteId: string): boolean {
    if (!this.pouring || !Number.isFinite(dt) || dt <= 0) return false;
    this.pourProgress = Math.min(1, this.pourProgress + dt / 1.12);
    const completed = this.pourProgress === 1;
    if (completed) this.pouring = false;
    this.publishPour(paletteId, completed);
    return completed;
  }

  endPour(paletteId: string): void {
    this.pouring = false;
    this.publishPour(paletteId);
  }

  resetPourVisual(): void {
    this.pourProgress = 1;
    this.pouring = false;
  }

  setBagSealProgress(progress: number): void {
    if (Number.isNaN(progress)) return;
    this.bagSealProgress = Math.min(1, Math.max(0, progress));
    this.bus.emit('craft:bag_seal', { progress: this.bagSealProgress, sealed: this.bagSealProgress >= .98 });
  }

  recipeChanged(before: DiyRecipe, after: DiyRecipe): void {
    this.detach();
    if (after.shellEnabled && (!before.shellEnabled || before.shellStyle !== after.shellStyle)) {
      this.bus.emit('craft:glaze_coat', { styleId: after.shellStyle, freezeSpray: false });
    }
    if (this.mode !== 'craft') return;
    if (before.paletteId !== after.paletteId || before.finish !== after.finish) {
      this.bus.emit('craft:pour_fx', { paletteId: after.paletteId });
    }
    if (before.addin !== after.addin && after.addin !== 'none') {
      this.bus.emit('craft:sprinkle_fx', { addin: after.addin });
    }
  }

  add(recipe: DiyRecipe, name?: string, thumbnailDataUrl: string | null = null): ShowcaseCreation {
    const createdAt = Math.max(this.now(), this.lastCreatedAt + 1);
    this.lastCreatedAt = createdAt;
    const prefix = 'sq-' + createdAt.toString(36);
    let id = prefix, suffix = 0;
    while (this.creations.some(item => item.id === id)) id = prefix + '-' + ++suffix;
    const item = { id, createdAt, squishCount: 0, thumbnailDataUrl, recipe: savedRecipe(recipe),
      name: name?.trim() || TOY_BY_ID[recipe.toyId].name };
    this.creations.unshift(item);
    if (this.creations.length > SHOWCASE_LIMIT) this.creations.pop();
    this.currentId = id;
    this.publish();
    return clone(item);
  }

  complete(recipe: DiyRecipe, name?: string, thumbnail?: string | null): ShowcaseCreation | null {
    if (this.mode !== 'craft' || this.step !== 'package') return null;
    const creation = this.add(recipe, name, thumbnail);
    this.exitCraftMode();
    this.bus.emit('craft:completed', { creation: clone(creation) });
    return creation;
  }

  load(id: string, canUse?: (recipe: SavedRecipe) => boolean): DiyRecipe | null {
    const item = this.creations.find(entry => entry.id === id);
    if (!item || (canUse && !canUse(item.recipe))) return null;
    this.currentId = id;
    return { ...item.recipe, customImageDataUrl: null };
  }

  detach(): void {
    this.currentId = null;
  }

  recordSquish(): void {
    const item = this.creations.find(entry => entry.id === this.currentId);
    if (!item) return;
    item.squishCount++;
    this.publish();
  }

  rename(id: string, name: string): boolean {
    const item = this.creations.find(entry => entry.id === id);
    if (!item || !name.trim()) return false;
    item.name = name.trim();
    this.publish();
    return true;
  }

  delete(id: string): boolean {
    const i = this.creations.findIndex(entry => entry.id === id);
    if (i < 0) return false;
    this.creations.splice(i, 1);
    if (id === this.currentId) this.detach();
    this.publish();
    return true;
  }

  private publish(): void {
    this.bus.emit('showcase:updated', { showcase: this.showcase });
  }
}
