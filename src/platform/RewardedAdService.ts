import { sdk as defaultSdk } from 'virtual:rgc-sdk';
import { formatAdFailureMessage, type RgcGameSdk } from '@rgc/game-kit/sdk';
import type { GameEngine } from '../core/GameEngine';
import type { AdPlacement, UnlockKey } from '../core/types';

export type AdOutcome = 'rewarded' | 'incomplete' | 'unavailable' | 'busy' | 'cooldown' | 'timeout' | 'failed';

export interface AdWatchOptions {
  itemKey?: UnlockKey;
  orderId?: string;
}

export interface RewardedAdHost {
  engine: GameEngine;
  setAdActive: (active: boolean) => void;
  flushSave: () => boolean | void;
  sdk?: RgcGameSdk;
  isSupported?: () => boolean;
  preloadDelayMs?: number;
}

export interface RewardedAdClient {
  readonly enabled: boolean;
  readonly busy: boolean;
  canShow(placement: AdPlacement, opts?: AdWatchOptions): boolean;
  getRemaining(placement: AdPlacement): number;
  getTrialProgress(itemKey: UnlockKey): number;
  getCooldownSec(placement: AdPlacement): number;
  trackIntent(placement: AdPlacement, opts?: AdWatchOptions): void;
  schedulePreload(): void;
  watch(placement: AdPlacement, opts?: AdWatchOptions): Promise<AdOutcome>;
  handlePause(): void;
  handleResume(): void;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

export class RewardedAdService implements RewardedAdClient {
  private readonly sdk: RgcGameSdk;
  private readonly engine: GameEngine;
  private readonly setAdActive: (active: boolean) => void;
  private readonly flushSave: RewardedAdHost['flushSave'];
  private readonly isSupported: () => boolean;
  private readonly preloadDelayMs: number;
  private readonly listeners = new Set<() => void>();
  private readonly offConfig: () => void;
  private preloadTimer: ReturnType<typeof setTimeout> | null = null;
  private saveRetry: ReturnType<typeof setTimeout> | null = null;
  private pending = false;
  private seq = 0;

  constructor(host: RewardedAdHost) {
    this.sdk = host.sdk ?? defaultSdk;
    this.engine = host.engine;
    this.setAdActive = host.setAdActive;
    this.flushSave = host.flushSave;
    this.isSupported = host.isSupported ?? (() => {
      const g = globalThis as { tap?: { createRewardedVideoAd?: unknown }; wx?: { createRewardedVideoAd?: unknown } };
      return Boolean(g.tap?.createRewardedVideoAd || g.wx?.createRewardedVideoAd);
    });
    this.preloadDelayMs = host.preloadDelayMs ?? 1500;
    this.sdk.ads.setHooks({
      onBeforeShow: () => {
        this.saveWithRetry();
        this.setAdActive(true);
      },
      onAfterClose: () => {
        this.setAdActive(false);
        this.notify();
      },
      onLoadingChange: () => this.notify(),
    });
    this.offConfig = this.sdk.config.onChange(() => this.refreshAvailability());
    this.refreshAvailability();
  }

  refreshAvailability(): void {
    this.engine.setAdExclusiveMode(this.enabled);
    this.notify();
  }

  get enabled(): boolean {
    if (!this.sdk.config.getBoolean('adsEnabled', false)) return false;
    if (this.sdk.platform.id === 'web') return false;
    return this.isSupported() && this.sdk.ads.isConfigured();
  }

  get busy(): boolean {
    return this.pending || this.sdk.ads.isBusy();
  }

  canShow(placement: AdPlacement, opts: AdWatchOptions = {}): boolean {
    if (!this.enabled) return false;
    const itemUnlocked = opts.itemKey ? this.engine.economy.unlockedKeys.has(opts.itemKey) : false;
    return this.engine.adRewards.canShow(placement, {
      coins: this.engine.progress.coins,
      itemKey: opts.itemKey,
      itemUnlocked,
      orderId: opts.orderId,
      canClaimDaily: this.engine.getDailyState().canClaimToday,
      hasBlindBoxPrizes: this.engine.economy.hasBlindBoxPrizes,
    });
  }

  getRemaining(placement: AdPlacement): number {
    return this.engine.adRewards.getRemaining(placement);
  }

  getTrialProgress(itemKey: UnlockKey): number {
    return this.engine.adRewards.getTrialProgress(itemKey);
  }

  getCooldownSec(placement: AdPlacement): number {
    return this.engine.adRewards.getCooldownSec(placement);
  }

  private track(name: string, data: Record<string, unknown>): void {
    try { this.sdk.telemetry.track(name, data); }
    catch (error) { console.warn('Ad telemetry failed', error); }
  }

  trackIntent(placement: AdPlacement, opts: AdWatchOptions = {}): void {
    if (!this.canShow(placement, opts)) return;
    this.track('ad_intent', {
      placement,
      platform: this.sdk.platform.id,
      coins: this.engine.progress.coins,
      remaining: this.getRemaining(placement),
    });
  }

  schedulePreload(): void {
    if (!this.enabled || this.busy || this.preloadTimer !== null) return;
    if (this.engine.telemetry.isInteracting) return;
    this.preloadTimer = setTimeout(() => {
      this.preloadTimer = null;
      if (this.enabled && !this.busy && !this.engine.telemetry.isInteracting) {
        this.sdk.ads.preload('default');
      }
    }, this.preloadDelayMs);
  }

  // Only for hosts which drive lifecycle manually. RgcGameSdk already forwards both signals.
  handlePause(): void {
    this.sdk.ads.handleAppPause();
  }

  handleResume(): void {
    this.sdk.ads.handleAppResume();
    this.refreshAvailability();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      try { listener(); }
      catch (error) { console.warn('Ad listener failed', error); }
    }
  }

  private saveWithRetry(): void {
    if (this.saveRetry !== null) clearTimeout(this.saveRetry);
    this.saveRetry = null;
    const flush = () => {
      try { return this.flushSave() !== false; }
      catch { return false; }
    };
    // The scheduler keeps failed writes dirty. Retry the snapshot, never the grant.
    if (!flush()) {
      this.saveRetry = setTimeout(() => {
        this.saveRetry = null;
        flush();
      }, 1500);
    }
  }

  async watch(placement: AdPlacement, opts: AdWatchOptions = {}): Promise<AdOutcome> {
    if (!this.enabled) return 'unavailable';
    if (this.busy) return 'busy';
    if (placement === 'order_bonus' && this.getCooldownSec('order_bonus') > 0) return 'cooldown';
    if (!this.canShow(placement, opts)) return 'unavailable';

    const requestId = `${placement}:${Date.now()}:${++this.seq}`;
    this.pending = true;
    try {
      this.notify();
      this.track('ad_button_click', {
        placement, requestId, platform: this.sdk.platform.id, coins: this.engine.progress.coins,
      });
      const result = await this.sdk.ads.showRewarded(placement);
      if (!result.rewarded) {
        const { reason } = result;
        const outcome = reason === 'incomplete' || reason === 'timeout' || reason === 'cooldown' || reason === 'busy'
          ? reason : 'failed';
        this.track(outcome === 'incomplete' ? 'ad_close_without_reward'
          : outcome === 'timeout' ? 'ad_timeout' : 'ad_load_fail', {
          placement, requestId, reason: result.reason,
        });
        return outcome;
      }
      if (!this.engine.claimAdReward(requestId, placement, opts)) {
        this.track('ad_duplicate_ignored', { placement, requestId });
        return 'unavailable';
      }
      this.saveWithRetry();
      this.track('ad_reward_granted', {
        placement, requestId, platform: this.sdk.platform.id,
      });
      return 'rewarded';
    } catch {
      this.track('ad_load_fail', { placement, requestId, reason: 'error' });
      return 'failed';
    } finally {
      this.pending = false;
      this.notify();
    }
  }

  dispose(): void {
    if (this.saveRetry !== null) clearTimeout(this.saveRetry);
    if (this.preloadTimer !== null) {
      clearTimeout(this.preloadTimer);
      this.preloadTimer = null;
    }
    this.offConfig();
    this.sdk.ads.setHooks({});
    this.engine.setAdExclusiveMode(false);
    this.listeners.clear();
  }
}

export function adOutcomeToast(outcome: AdOutcome): string | null {
  switch (outcome) {
    case 'incomplete': return '未看完激励视频，未发放奖励';
    case 'cooldown': return '稍后再试，激励冷却中';
    case 'timeout': return formatAdFailureMessage('timeout');
    case 'failed': return '当前广告开小差了，请稍后再试';
    default: return null;
  }
}
