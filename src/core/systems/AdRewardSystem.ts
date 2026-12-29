import { defaultRecipe } from '../data/toys';
import type { EventBus } from '../EventBus';
import type { AdDailyState, AdPlacement, DiyRecipe, SavedRecipe, ToyId, UnlockCategory, UnlockKey } from '../types';
import { BLIND_BOX_COST, localDayKey } from './EconomySystem';

export const AD_ORDER_BONUS_COINS = 60;
export const AD_GACHA_TOPUP_COINS = 60;
export const AD_TRIAL_DURATION_SEC = 0;
export const AD_TRIAL_UNLOCK_VIEWS = 1;
export const AD_MOLD_UNLOCK_VIEWS = 1;
export const AD_ORDER_BONUS_COOLDOWN_MS = 0;

export function getRequiredUnlockViews(_itemKey: UnlockKey): number {
  return AD_TRIAL_UNLOCK_VIEWS;
}

export const AD_DAILY_LIMITS: Readonly<Record<AdPlacement, number>> = Object.freeze({
  recipe_trial: 10,
  order_bonus: 6,
  gacha_topup: 2,
  gacha_free: 3,
  daily_double: 1,
});

const MAX_CLAIMED_IDS = 32;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ALL_PLACEMENTS: readonly AdPlacement[] = ['recipe_trial', 'order_bonus', 'gacha_topup', 'gacha_free', 'daily_double'];

function cleanStringList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.trim() && !out.includes(item)) out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

function cleanProgressMap(value: unknown): Record<UnlockKey, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<UnlockKey, number> = {};
  let count = 0;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (count >= 48) break;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      out[key] = Math.min(getRequiredUnlockViews(key), Math.floor(raw));
      count++;
    }
  }
  return out;
}

export function normalizeAdState(raw: unknown): AdDailyState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const dayKey = typeof r.dayKey === 'string' && DAY_PATTERN.test(r.dayKey) ? r.dayKey : '';
  const count = (v: unknown, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : 0;
  const rawLast = r.lastShownAt && typeof r.lastShownAt === 'object' && !Array.isArray(r.lastShownAt)
    ? r.lastShownAt as Record<string, unknown> : {};
  const lastShownAt: Partial<Record<AdPlacement, number>> = {};
  for (const key of ALL_PLACEMENTS) {
    const ts = rawLast[key];
    if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) lastShownAt[key] = Math.floor(ts);
  }
  const trialUnlockProgress = cleanProgressMap(r.trialUnlockProgress);
  const state: AdDailyState = {
    dayKey,
    recipeTrialCount: count(r.recipeTrialCount, 20),
    orderBonusCount: count(r.orderBonusCount, 20),
    gachaTopupCount: count(r.gachaTopupCount, 20),
    gachaFreeCount: count(r.gachaFreeCount, 20),
    dailyDoubleCount: count(r.dailyDoubleCount, 5),
    triedKeys: cleanStringList(r.triedKeys, 32),
    trialUnlockProgress,
    lastShownAt,
    claimedRequestIds: cleanStringList(r.claimedRequestIds, MAX_CLAIMED_IDS),
  };
  const empty = !state.dayKey && !state.recipeTrialCount && !state.orderBonusCount
    && !state.gachaTopupCount && !state.gachaFreeCount && !state.dailyDoubleCount
    && !state.triedKeys.length && !state.claimedRequestIds.length
    && !Object.keys(state.lastShownAt).length && !Object.keys(trialUnlockProgress).length;
  return empty ? undefined : state;
}

export interface AdEligibilityContext {
  coins: number;
  itemKey?: UnlockKey;
  itemUnlocked?: boolean;
  orderId?: string;
  canClaimDaily?: boolean;
  hasBlindBoxPrizes?: boolean;
}

export interface ActiveAdTrial {
  itemKey: UnlockKey;
  category: 'toy' | 'palette' | 'addin';
  itemId: string;
  remainingSec: number;
  returnRecipe: SavedRecipe;
}

export class AdRewardSystem {
  private state: AdDailyState = {
    dayKey: '', recipeTrialCount: 0, orderBonusCount: 0, gachaTopupCount: 0,
    gachaFreeCount: 0, dailyDoubleCount: 0,
    triedKeys: [], trialUnlockProgress: {}, lastShownAt: {}, claimedRequestIds: [],
  };
  private claimedOrderIds = new Set<string>();
  private trial: ActiveAdTrial | null = null;
  private hasActivity = false;
  private settling = false;

  constructor(private readonly bus: EventBus, private readonly now: () => number = Date.now) {}

  get activeTrial(): Readonly<ActiveAdTrial> | null { return this.trial; }
  get isSettling(): boolean { return this.settling; }

  hydrate(raw?: AdDailyState): void {
    this.trial = null;
    this.claimedOrderIds.clear();
    const clean = normalizeAdState(raw);
    if (!clean) {
      this.state = {
        dayKey: '', recipeTrialCount: 0, orderBonusCount: 0, gachaTopupCount: 0,
        gachaFreeCount: 0, dailyDoubleCount: 0,
        triedKeys: [], trialUnlockProgress: {}, lastShownAt: {}, claimedRequestIds: [],
      };
      this.hasActivity = false;
      return;
    }
    this.state = {
      ...clean,
      triedKeys: [...clean.triedKeys],
      trialUnlockProgress: { ...(clean.trialUnlockProgress ?? {}) },
      lastShownAt: { ...clean.lastShownAt },
      claimedRequestIds: [...clean.claimedRequestIds],
    };
    this.hasActivity = true;
    this.rollover();
  }

  exportState(): AdDailyState | undefined {
    if (!this.hasActivity) return undefined;
    this.rollover();
    return {
      ...this.state,
      triedKeys: [...this.state.triedKeys],
      trialUnlockProgress: { ...(this.state.trialUnlockProgress ?? {}) },
      lastShownAt: { ...this.state.lastShownAt },
      claimedRequestIds: [...this.state.claimedRequestIds],
    };
  }

  private rollover(): string {
    const today = localDayKey(this.now());
    if (this.state.dayKey === today) return today;
    this.state.dayKey = today;
    this.state.recipeTrialCount = 0;
    this.state.orderBonusCount = 0;
    this.state.gachaTopupCount = 0;
    this.state.gachaFreeCount = 0;
    this.state.dailyDoubleCount = 0;
    this.state.triedKeys = [];
    this.claimedOrderIds.clear();
    return today;
  }

  private countFor(placement: AdPlacement): number {
    this.rollover();
    switch (placement) {
      case 'recipe_trial': return this.state.recipeTrialCount;
      case 'order_bonus': return this.state.orderBonusCount;
      case 'gacha_free': return this.state.gachaFreeCount ?? 0;
      case 'daily_double': return this.state.dailyDoubleCount ?? 0;
      default: return this.state.gachaTopupCount;
    }
  }

  getRemaining(placement: AdPlacement): number {
    return Math.max(0, AD_DAILY_LIMITS[placement] - this.countFor(placement));
  }

  getTrialProgress(itemKey: UnlockKey): number {
    return this.state.trialUnlockProgress?.[itemKey] ?? 0;
  }

  getCooldownSec(placement: AdPlacement): number {
    if (placement !== 'order_bonus' || AD_ORDER_BONUS_COOLDOWN_MS <= 0) return 0;
    const last = this.state.lastShownAt.order_bonus ?? 0;
    if (!last) return 0;
    return Math.max(0, Math.ceil((last + AD_ORDER_BONUS_COOLDOWN_MS - this.now()) / 1000));
  }

  canShow(placement: AdPlacement, ctx: AdEligibilityContext): boolean {
    if (this.getRemaining(placement) <= 0) return false;
    if (placement === 'gacha_free') return ctx.hasBlindBoxPrizes !== false;
    if (placement === 'daily_double') return Boolean(ctx.canClaimDaily);
    if (placement === 'gacha_topup') {
      const gap = BLIND_BOX_COST - ctx.coins;
      return gap > 0 && gap <= AD_GACHA_TOPUP_COINS;
    }
    if (placement === 'order_bonus') {
      if (this.getCooldownSec('order_bonus') > 0) return false;
      return !ctx.orderId || !this.claimedOrderIds.has(ctx.orderId);
    }
    if (!ctx.itemKey || ctx.itemUnlocked) return false;
    const [category] = ctx.itemKey.split(':') as [UnlockCategory];
    return category === 'toy' || category === 'theme';
  }

  hasClaimed(requestId: string): boolean {
    return this.state.claimedRequestIds.includes(requestId);
  }

  claim(requestId: string, placement: AdPlacement, ctx: AdEligibilityContext,
    grant: (coins: number, unlock?: UnlockKey) => boolean): boolean {
    if (this.settling || !requestId || this.hasClaimed(requestId) || !this.canShow(placement, ctx)) return false;
    const coins = placement === 'order_bonus' ? AD_ORDER_BONUS_COINS
      : placement === 'gacha_topup' ? AD_GACHA_TOPUP_COINS : 0;
    const itemKey = placement === 'recipe_trial' ? ctx.itemKey : undefined;
    const next = itemKey ? this.getTrialProgress(itemKey) + 1 : 0;
    const unlock = itemKey && next >= getRequiredUnlockViews(itemKey) ? itemKey : undefined;

    // Economy events are synchronous. Block re-entry and intermediate saves until the ledger is complete.
    this.settling = true;
    try {
      if (!grant(coins, unlock)) return false;
      this.recordClaim(requestId, placement, ctx, unlock ? 0 : next);
    } finally {
      this.settling = false;
    }
    this.bus.emit('ad:reward_claimed', { placement, requestId, coins, itemKey: ctx.itemKey });
    return true;
  }

  private recordClaim(requestId: string, placement: AdPlacement, ctx: AdEligibilityContext, remainingProgress: number) {
    this.hasActivity = true;
    this.state.claimedRequestIds.push(requestId);
    if (this.state.claimedRequestIds.length > MAX_CLAIMED_IDS) {
      this.state.claimedRequestIds.splice(0, this.state.claimedRequestIds.length - MAX_CLAIMED_IDS);
    }
    this.state.lastShownAt[placement] = this.now();
    if (placement === 'recipe_trial') {
      this.state.recipeTrialCount++;
      if (ctx.itemKey) {
        if (!this.state.triedKeys.includes(ctx.itemKey)) this.state.triedKeys.push(ctx.itemKey);
        const progress = this.state.trialUnlockProgress ?? (this.state.trialUnlockProgress = {});
        if (remainingProgress) progress[ctx.itemKey] = remainingProgress;
        else delete progress[ctx.itemKey];
      }
    } else if (placement === 'order_bonus') {
      this.state.orderBonusCount++;
      if (ctx.orderId) this.claimedOrderIds.add(ctx.orderId);
    } else if (placement === 'gacha_free') {
      this.state.gachaFreeCount = (this.state.gachaFreeCount ?? 0) + 1;
    } else if (placement === 'daily_double') {
      this.state.dailyDoubleCount = (this.state.dailyDoubleCount ?? 0) + 1;
    } else {
      this.state.gachaTopupCount++;
    }
  }

  startTrial(itemKey: UnlockKey, current: DiyRecipe, returnRecipe: SavedRecipe): DiyRecipe | null {
    const [category, itemId] = itemKey.split(':') as [UnlockCategory, string];
    if ((category !== 'toy' && category !== 'palette' && category !== 'addin') || !itemId) return null;
    this.trial = { itemKey, category, itemId, remainingSec: AD_TRIAL_DURATION_SEC, returnRecipe: { ...returnRecipe } };
    this.bus.emit('ad:trial_state', { active: true, itemKey, remainingSec: AD_TRIAL_DURATION_SEC });
    const next = category === 'toy' ? defaultRecipe(itemId as ToyId)
      : { ...current, [category === 'palette' ? 'paletteId' : 'addin']: itemId };
    return { ...next, customImageDataUrl: null };
  }

  stepTrial(dt: number): SavedRecipe | null {
    if (!this.trial || this.trial.remainingSec <= 0) return null;
    this.trial.remainingSec = Math.max(0, this.trial.remainingSec - dt);
    if (this.trial.remainingSec > 0) return null;
    const restore = this.trial.returnRecipe;
    const itemKey = this.trial.itemKey;
    this.trial = null;
    this.bus.emit('ad:trial_state', { active: false, itemKey, remainingSec: 0 });
    return restore;
  }

  cancelTrial(): void {
    if (!this.trial) return;
    const itemKey = this.trial.itemKey;
    this.trial = null;
    this.bus.emit('ad:trial_state', { active: false, itemKey, remainingSec: 0 });
  }
}
