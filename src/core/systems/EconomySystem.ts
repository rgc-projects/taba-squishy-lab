import {
  ADDIN_CATALOG, defaultRecipe, DISH_SKINS, FINISH_BY_ID, GLAZE_PALETTES, SHELL_BY_ID, TOY_CATALOG, UNLOCKABLE_THEMES,
} from '../data/toys';
import { EventBus } from '../EventBus';
import type {
  DailyCheckInState, DiyRecipe, GachaResult, SaveDataV3, SavedRecipe, ShopItemDef, UnlockCategory, UnlockKey, VisualProfileId,
} from '../types';

export const BLIND_BOX_COST = 85;
export const DAILY_REWARDS = [40, 55, 70, 90, 110, 140, 200] as const;
const DAILY_ZEN = [4, 5, 6, 8, 10, 12, 15] as const;
const THEME_NAMES: Record<VisualProfileId, string> = {
  cream_atelier: '奶油手作台', sakura_patisserie: '樱花甜品屋', midnight_lofi: '深夜治愈棚',
};

export type UnlockPolicy = 'ad_only' | 'coin';

/**
 * Scheme C monetization policy: high-impact molds ('toy') and studio themes ('theme')
 * unlock via 1 rewarded ad on mini-game targets (excluding coins & blind-box pool),
 * while palettes, add-ins, and dishes stay in the soft-currency + blind-box economy.
 */
export function isAdExclusiveCategory(category: UnlockCategory): boolean {
  return category === 'toy' || category === 'theme';
}

type CatalogEntry = Omit<ShopItemDef, 'unlocked'>;
type SpendCoins = (amount: number) => void | boolean;
type Daily = SaveDataV3['daily'];

function entry(category: UnlockCategory, id: string, name: string, cost = 0): CatalogEntry {
  return { key: `${category}:${id}`, category, id, name, cost,
    rarity: !cost ? 'classic' : category === 'palette' ? 'limited' : 'rare' };
}

const CATALOG: CatalogEntry[] = [
  ...TOY_CATALOG.map(t => entry('toy', t.id, t.name, t.unlockCost)),
  ...GLAZE_PALETTES.map(p => entry('palette', p.id, p.name, p.unlockCost)),
  ...ADDIN_CATALOG.map(a => entry('addin', a.id, a.name, a.unlockCost)),
  ...Object.entries(UNLOCKABLE_THEMES).map(([id, cost]) =>
    entry('theme', id, THEME_NAMES[id as VisualProfileId], cost)),
  ...DISH_SKINS.map(dish => ({ ...dish, category: 'dish' as const, key: `dish:${dish.id}` })),
];
const BY_KEY = new Map(CATALOG.map(item => [item.key, item]));
const FREE_KEYS = CATALOG.filter(item => !item.cost).map(item => item.key);

export function recipeKeys(recipe: SavedRecipe): UnlockKey[] {
  return [`toy:${recipe.toyId}`, `palette:${recipe.paletteId}`, `addin:${recipe.addin}`];
}

export function normalizeUnlockKeys(keys: readonly string[]): UnlockKey[] {
  return [...new Set([...FREE_KEYS, ...keys.filter(key => BY_KEY.has(key))])];
}

export function localDayKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Compare calendar labels, not elapsed local hours (a day may be 23 or 25 hours).
function dayNumber(key: unknown): number {
  if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return NaN;
  const date = new Date(key + 'T00:00:00Z');
  if (date.getUTCDate() !== Number(key.slice(-2))) return NaN;
  return date.getTime() / 86_400_000;
}

export function normalizeDaily({ streak, lastClaimDay }: { streak?: unknown; lastClaimDay?: unknown }): Daily {
  if (typeof lastClaimDay !== 'string' || !Number.isFinite(dayNumber(lastClaimDay))) {
    return { streak: 0, lastClaimDay: null };
  }
  const valid = typeof streak === 'number' && Number.isInteger(streak) && streak >= 1 && streak <= DAILY_REWARDS.length;
  return { streak: valid ? streak : 1, lastClaimDay };
}

function drawWeight(item: CatalogEntry): number {
  return item.category === 'toy' ? 3 : 4;
}

export class EconomySystem {
  readonly unlockedKeys = new Set<UnlockKey>(FREE_KEYS);
  private readonly trialKeys = new Set<UnlockKey>();
  adExclusiveEnabled = false;
  daily: Daily = { streak: 0, lastClaimDay: null };
  private spending = false;

  constructor(private readonly bus = new EventBus()) {}

  hydrate(unlockedKeys: readonly string[], daily: Daily): void {
    this.clearTrial();
    this.unlockedKeys.clear();
    for (const key of normalizeUnlockKeys(unlockedKeys)) this.unlockedKeys.add(key);
    this.daily = normalizeDaily(daily);
  }

  isUnlocked(category: UnlockCategory, id: string): boolean {
    return this.unlockedKeys.has(`${category}:${id}`);
  }

  ownsRecipe(recipe: SavedRecipe): boolean {
    return recipeKeys(recipe).every(key => this.unlockedKeys.has(key));
  }

  setTrialKeys(keys: readonly UnlockKey[]): string[] {
    this.clearTrial();
    const names: string[] = [];
    for (const key of keys) {
      const item = BY_KEY.get(key);
      if (!item || item.category === 'theme' || item.category === 'dish'
        || this.unlockedKeys.has(key) || this.trialKeys.has(key)) continue;
      this.trialKeys.add(key);
      names.push(item.name);
    }
    return names;
  }

  clearTrial(): void {
    this.trialKeys.clear();
  }

  canUse(category: UnlockCategory, id: string, sandbox: boolean): boolean {
    const key = `${category}:${id}`;
    return this.unlockedKeys.has(key) || this.trialKeys.has(key) || (sandbox && BY_KEY.has(key));
  }

  canUseRecipe(recipe: SavedRecipe, sandbox: boolean): boolean {
    return this.canUse('toy', recipe.toyId, sandbox) && this.canUse('palette', recipe.paletteId, sandbox)
      && this.canUse('addin', recipe.addin, sandbox);
  }

  resolveRecipePatch(before: DiyRecipe, patch: Partial<DiyRecipe>, sandbox: boolean): DiyRecipe {
    const toyId = patch.toyId && this.canUse('toy', patch.toyId, sandbox) ? patch.toyId : before.toyId;
    // Revoke the previous toy's trial before checking any add-ins in the same patch.
    if (toyId !== before.toyId) this.clearTrial();
    const base = toyId === before.toyId ? before : defaultRecipe(toyId);
    const after = { ...base, ...patch, toyId };
    if (!this.canUse('palette', after.paletteId, sandbox)) after.paletteId = base.paletteId;
    if (!this.canUse('addin', after.addin, sandbox)) after.addin = base.addin;
    if (!Object.hasOwn(FINISH_BY_ID, after.finish)) after.finish = base.finish;
    if (!Object.hasOwn(SHELL_BY_ID, after.shellStyle)) after.shellStyle = base.shellStyle;
    after.softnessBias = Number.isFinite(after.softnessBias) ? Math.max(-.5, Math.min(.5, after.softnessBias)) : 0;
    return after;
  }

  getCatalog(): ShopItemDef[] {
    return CATALOG.map(item => ({ ...item, unlocked: this.unlockedKeys.has(item.key) }));
  }

  getPrice(category: UnlockCategory, id: string) {
    return BY_KEY.get(`${category}:${id}`)?.cost ?? 0;
  }

  get hasLockedItems() { return this.unlockedKeys.size < CATALOG.length; }

  isAdExclusive(category: UnlockCategory, id: string): boolean {
    if (!this.adExclusiveEnabled || !isAdExclusiveCategory(category)) return false;
    return this.getPrice(category, id) > 0;
  }

  getBlindBoxPool(): CatalogEntry[] {
    return CATALOG.filter(item => !this.unlockedKeys.has(item.key) && !this.isAdExclusive(item.category, item.id));
  }

  get hasBlindBoxPrizes(): boolean {
    return this.getBlindBoxPool().length > 0;
  }

  private charge(coins: number, cost: number, spendCoins: SpendCoins): boolean {
    // A synchronous balance listener can try to purchase again while the first debit is in flight.
    if (this.spending || !Number.isFinite(coins) || coins < cost) return false;
    this.spending = true;
    try { return spendCoins(cost) !== false; }
    finally { this.spending = false; }
  }

  buyItem(category: UnlockCategory, id: string, coins: number, spendCoins: SpendCoins): boolean {
    const item = BY_KEY.get(`${category}:${id}`);
    if (!item || this.unlockedKeys.has(item.key) || this.isAdExclusive(category, id) || !this.charge(coins, item.cost, spendCoins)) return false;
    this.unlockedKeys.add(item.key);
    this.trialKeys.delete(item.key);
    this.bus.emit('shop:unlocked', { item: { ...item, unlocked: true } });
    return true;
  }

  unlockFree(key: UnlockKey): ShopItemDef | null {
    const item = BY_KEY.get(key);
    if (!item || this.unlockedKeys.has(item.key)) return null;
    this.unlockedKeys.add(item.key);
    this.trialKeys.delete(item.key);
    const unlocked: ShopItemDef = { ...item, unlocked: true };
    this.bus.emit('shop:unlocked', { item: unlocked });
    return unlocked;
  }

  private rollBlindBox(rng: () => number): GachaResult {
    const locked = this.getBlindBoxPool();
    let result: GachaResult;
    if (locked.length) {
      let ticket = rng() * locked.reduce((sum, item) => sum + drawWeight(item), 0);
      const item = locked.find(candidate => (ticket -= drawWeight(candidate)) < 0) ?? locked[locked.length - 1];
      this.unlockedKeys.add(item.key);
      this.trialKeys.delete(item.key);
      result = { item: { ...item, unlocked: true }, isDuplicateJackpot: false, bonusCoins: 0, bonusZen: 0 };
    } else {
      result = { item: null, isDuplicateJackpot: true, bonusCoins: 60, bonusZen: 25 };
    }
    this.bus.emit('gacha:drawn', result);
    return result;
  }

  drawBlindBox(coins: number, spendCoins: SpendCoins, rng: () => number): GachaResult | null {
    if (!this.charge(coins, BLIND_BOX_COST, spendCoins)) return null;
    return this.rollBlindBox(rng);
  }

  drawFreeBlindBox(rng: () => number): GachaResult {
    return this.rollBlindBox(rng);
  }

  getDailyState(todayKey: string): DailyCheckInState {
    const { streak, lastClaimDay } = this.daily;
    const today = dayNumber(todayKey);
    const elapsed = lastClaimDay ? today - dayNumber(lastClaimDay) : 1;
    return { streak: elapsed > 1 ? 0 : streak, lastClaimDay, canClaimToday: Number.isFinite(today) && elapsed > 0 };
  }

  claimDailyReward(todayKey: string, grantCoins: (amount: number) => void, grantZen: (amount: number) => void, multiplier = 1): boolean {
    const state = this.getDailyState(todayKey);
    if (!state.canClaimToday) return false;
    const index = state.streak % DAILY_REWARDS.length;
    const claim = { streak: index + 1, lastClaimDay: todayKey };
    this.daily = claim;
    const mult = multiplier === 2 ? 2 : 1;
    const rewardCoins = DAILY_REWARDS[index] * mult, rewardZen = DAILY_ZEN[index] * mult;
    grantCoins(rewardCoins);
    grantZen(rewardZen);
    this.bus.emit('daily:claimed', { ...claim, rewardCoins, rewardZen });
    return true;
  }
}
