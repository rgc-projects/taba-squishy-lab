import { afterEach, describe, expect, it, vi } from 'vitest';
import { TapTapPlatformAdapter } from '@rgc/game-kit/adapter/taptap';
import { WebPlatformAdapter } from '@rgc/game-kit/adapter/web';
import { WeChatPlatformAdapter } from '@rgc/game-kit/adapter/wechat';
import { LocalCloudProvider } from '@rgc/game-kit/cloud/local';
import { createGameSdk } from '@rgc/game-kit/sdk';
import { GameEngine } from '../src/core/GameEngine';
import {
  AD_GACHA_TOPUP_COINS, AD_ORDER_BONUS_COINS, AD_ORDER_BONUS_COOLDOWN_MS, AD_TRIAL_DURATION_SEC,
} from '../src/core/systems/AdRewardSystem';
import { createDefaultSave, decodeSaveCode, encodeSaveCode } from '../src/platform/ProgressStore';
import { RewardedAdService } from '../src/platform/RewardedAdService';
import { HudView } from '../src/ui/HudView';
import { ShopGachaModal } from '../src/ui/ShopGachaModal';
import rgcConfig from '../rgc.config';
import { mockDom } from './mock-dom';

function fakeMiniRuntime(outcome: { isEnded?: boolean; failShow?: boolean } = { isEnded: true }) {
  let closeCb: ((res?: { isEnded?: boolean }) => void) | undefined;
  let errorCb: ((err: unknown) => void) | undefined;
  const load = vi.fn(async () => {});
  const show = vi.fn(async () => {
    if (outcome.failShow) throw Error('no fill');
    queueMicrotask(() => closeCb?.({ isEnded: outcome.isEnded }));
  });
  const ad = {
    load, show,
    onClose: (cb: (res?: { isEnded?: boolean }) => void) => { closeCb = cb; },
    offClose: (cb: (res?: { isEnded?: boolean }) => void) => { if (closeCb === cb) closeCb = undefined; },
    onError: (cb: (err: unknown) => void) => { errorCb = cb; },
    offError: (cb: (err: unknown) => void) => { if (errorCb === cb) errorCb = undefined; },
  };
  return {
    ad, load, show,
    runtime: {
      createRewardedVideoAd: vi.fn(() => ad),
      getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844 }),
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Headless AdRewardSystem & SQ3 persistence', () => {
  it('enforces daily caps, cooldowns, gacha shortfall bounds, idempotency, and midnight rollover', () => {
    let now = new Date(2026, 11, 19, 10, 0).getTime();
    const game = new GameEngine({ now: () => now });
    // Default save omits ads until first claim (100% legacy-compatible).
    expect(game.exportSave()).toEqual(createDefaultSave());

    // Starting coins = 30 => gap to 85 is 55 (<= 60), eligible for gacha_topup.
    expect(game.adRewards.canShow('gacha_topup', { coins: 20 })).toBe(false); // gap 65 > 60
    expect(game.adRewards.canShow('gacha_topup', { coins: 85 })).toBe(false); // gap 0
    expect(game.adRewards.canShow('gacha_topup', { coins: 30 })).toBe(true);
    expect(game.claimAdReward('req-topup-1', 'gacha_topup')).toBe(true);
    expect(game.progress.coins).toBe(30 + AD_GACHA_TOPUP_COINS);
    // Duplicate requestId or second claim on same day is blocked.
    expect(game.claimAdReward('req-topup-1', 'gacha_topup')).toBe(false);
    expect(game.adRewards.getRemaining('gacha_topup')).toBe(0);

    // Order bonus: 2/day, 30-min cooldown, once per orderId.
    expect(game.claimAdReward('req-ord-1', 'order_bonus', { orderId: 'ord-a' })).toBe(true);
    expect(game.progress.coins).toBe(30 + AD_GACHA_TOPUP_COINS + AD_ORDER_BONUS_COINS);
    expect(game.adRewards.getCooldownSec('order_bonus')).toBeGreaterThan(1700);
    expect(game.claimAdReward('req-ord-2', 'order_bonus', { orderId: 'ord-b' })).toBe(false);
    now += AD_ORDER_BONUS_COOLDOWN_MS;
    expect(game.claimAdReward('req-ord-2', 'order_bonus', { orderId: 'ord-a' })).toBe(false); // same orderId
    expect(game.claimAdReward('req-ord-2', 'order_bonus', { orderId: 'ord-b' })).toBe(true);
    now += AD_ORDER_BONUS_COOLDOWN_MS;
    expect(game.claimAdReward('req-ord-3', 'order_bonus', { orderId: 'ord-c' })).toBe(false); // daily cap 2

    // SQ3 round-trip retains ad state.
    const saved = game.exportSave();
    expect(saved.ads).toBeDefined();
    const restored = new GameEngine({ now: () => now });
    restored.hydrateSave(decodeSaveCode(encodeSaveCode(saved)));
    expect(restored.adRewards.getRemaining('gacha_topup')).toBe(0);
    expect(restored.adRewards.getRemaining('order_bonus')).toBe(0);
    expect(restored.adRewards.hasClaimed('req-topup-1')).toBe(true);

    // Next local day resets daily caps while keeping claimed requestId history.
    now = new Date(2026, 11, 20, 0, 1).getTime();
    expect(restored.adRewards.getRemaining('gacha_topup')).toBe(1);
    expect(restored.adRewards.getRemaining('order_bonus')).toBe(2);
    expect(restored.adRewards.hasClaimed('req-topup-1')).toBe(true);
  });

  it('grants a 45-second locked mold trial without permanently unlocking, then restores original toy', () => {
    const game = new GameEngine();
    expect(game.selectedToyId).toBe('taba_paw');
    expect(game.economy.isUnlocked('toy', 'butter_toast')).toBe(false);

    expect(game.claimAdReward('req-trial-1', 'recipe_trial', { itemKey: 'toy:butter_toast' })).toBe(true);
    expect(game.selectedToyId).toBe('butter_toast');
    expect(game.economy.isUnlocked('toy', 'butter_toast')).toBe(false);
    expect(game.exportSave().activeRecipe.toyId).toBe('taba_paw');
    expect(game.adRewards.activeTrial?.remainingSec).toBe(AD_TRIAL_DURATION_SEC);
    // Same item cannot be retried twice on the same day.
    expect(game.adRewards.canShow('recipe_trial', { coins: 30, itemKey: 'toy:butter_toast', itemUnlocked: false })).toBe(false);
    // Dishes and themes are excluded from recipe trial.
    expect(game.adRewards.canShow('recipe_trial', { coins: 30, itemKey: 'dish:sakura_lace', itemUnlocked: false })).toBe(false);

    game.step(44);
    expect(game.selectedToyId).toBe('butter_toast');
    game.step(2);
    expect(game.selectedToyId).toBe('taba_paw');
    expect(game.adRewards.activeTrial).toBeNull();
  });
});

describe('Mini-program RewardedAdService (TapTap & WeChat vs Web)', () => {
  it('stays completely disabled on Web target and when mini-program adUnitIds are placeholders', () => {
    expect(rgcConfig.targets.web.defaultRemoteConfig?.adsEnabled).toBe(false);
    const game = new GameEngine();
    const webSdk = createGameSdk({
      gameId: 'taba-squishy-lab', platform: new WebPlatformAdapter(), cloud: new LocalCloudProvider(),
      defaultRemoteConfig: { adsEnabled: true },
    });
    const webAds = new RewardedAdService({ engine: game, sdk: webSdk, setAdActive: vi.fn(), flushSave: vi.fn() });
    expect(webAds.enabled).toBe(false);
    expect(webAds.canShow('gacha_topup')).toBe(false);
    webAds.dispose();

    const { runtime } = fakeMiniRuntime();
    const placeholderSdk = createGameSdk({
      gameId: 'taba-squishy-lab',
      platform: new TapTapPlatformAdapter({ runtimeProvider: () => runtime, allowWebMockFallback: false }),
      cloud: new LocalCloudProvider(),
      ads: rgcConfig.targets.taptap.ads,
      defaultRemoteConfig: { adsEnabled: true },
    });
    const placeholderAds = new RewardedAdService({
      engine: game, sdk: placeholderSdk, isSupported: () => true, setAdActive: vi.fn(), flushSave: vi.fn(),
    });
    expect(placeholderAds.enabled).toBe(false);
    placeholderAds.dispose();
  });

  it.each(['taptap', 'wechat'] as const)('plays rewarded video, locks ASMR audio, and credits coins on %s mini-game', async target => {
    vi.useFakeTimers();
    const game = new GameEngine();
    const { runtime, load, show } = fakeMiniRuntime({ isEnded: true });
    const platform = target === 'taptap'
      ? new TapTapPlatformAdapter({ runtimeProvider: () => runtime, allowWebMockFallback: false })
      : new WeChatPlatformAdapter({ runtimeProvider: () => runtime, allowWebMockFallback: false });
    const sdk = createGameSdk({
      gameId: 'taba-squishy-lab', platform, cloud: new LocalCloudProvider(),
      ads: { rewardedDefault: '1065042', rewardedLandscape: '1065044' },
      defaultRemoteConfig: { adsEnabled: true },
    });
    const audioStates: boolean[] = [];
    const flushSave = vi.fn();
    const ads = new RewardedAdService({
      engine: game, sdk, isSupported: () => true, setAdActive: a => audioStates.push(a), flushSave, preloadDelayMs: 1000,
    });
    expect(ads.enabled).toBe(true);

    // Delayed preload waits until idle delay.
    ads.schedulePreload();
    expect(load).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(load).toHaveBeenCalledOnce();

    // Complete watch grants +60 coins, locks & restores audio, flushes save.
    const outcome = await ads.watch('gacha_topup');
    expect(outcome).toBe('rewarded');
    expect(show).toHaveBeenCalledOnce();
    expect(audioStates).toEqual([true, false]);
    expect(flushSave).toHaveBeenCalledTimes(2);
    expect(game.progress.coins).toBe(30 + AD_GACHA_TOPUP_COINS);
    expect(sdk.telemetry.getRecent().map(e => e.name)).toContain('ad_reward_granted');
    ads.dispose();
  });

  it('grants zero coins on early close (isEnded: false) and recovers audio safely', async () => {
    const game = new GameEngine();
    const { runtime } = fakeMiniRuntime({ isEnded: false });
    const sdk = createGameSdk({
      gameId: 'taba-squishy-lab',
      platform: new TapTapPlatformAdapter({ runtimeProvider: () => runtime, allowWebMockFallback: false }),
      cloud: new LocalCloudProvider(),
      ads: { rewardedDefault: '1065042' },
      defaultRemoteConfig: { adsEnabled: true },
    });
    const audioStates: boolean[] = [];
    const ads = new RewardedAdService({
      engine: game, sdk, isSupported: () => true, setAdActive: a => audioStates.push(a), flushSave: vi.fn(),
    });
    const outcome = await ads.watch('gacha_topup');
    expect(outcome).toBe('incomplete');
    expect(game.progress.coins).toBe(30);
    expect(audioStates).toEqual([true, false]);
    ads.dispose();
  });
});

describe('UI placements for 3 mini-program rewarded slots', () => {
  it('shows gacha topup, shop trial, and delivery bonus only when mini-program ads are enabled and eligible', async () => {
    vi.useFakeTimers();
    const host = mockDom();
    const game = new GameEngine();
    const { runtime } = fakeMiniRuntime({ isEnded: true });
    const sdk = createGameSdk({
      gameId: 'taba-squishy-lab',
      platform: new TapTapPlatformAdapter({ runtimeProvider: () => runtime, allowWebMockFallback: false }),
      cloud: new LocalCloudProvider(),
      ads: { rewardedDefault: '1065042' },
      defaultRemoteConfig: { adsEnabled: true },
    });
    const ads = new RewardedAdService({
      engine: game, sdk, isSupported: () => true, setAdActive: vi.fn(), flushSave: vi.fn(),
    });
    const hud = new HudView(host, game, {
      ads, onLocked: vi.fn(), onOpenShop: vi.fn(), onUserGesture: vi.fn(), onToggleCraft: vi.fn(),
      onOpenShowcase: vi.fn(), onOpenShare: vi.fn(), onOpenSettings: vi.fn(), onQuickSnapshot: vi.fn(),
    });
    hud.start();
    const shop = new ShopGachaModal(host, game, ads, msg => hud.showToast(msg));

    // 1. Gacha shortfall top-up (coins=30, gap=55 <= 60 => visible).
    shop.open('gacha');
    const topupBtn = host.querySelector<HTMLButtonElement>('.ad-reward-btn')!;
    expect(topupBtn.hidden).toBe(false);
    topupBtn.click();
    await vi.advanceTimersByTimeAsync(500);
    expect(game.progress.coins).toBe(90);
    expect(topupBtn.hidden).toBe(true);

    // 2. Locked mold 45s trial button in Shop tab.
    shop.open('shop');
    const trialBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('.ad-trial-btn')).filter(b => !b.hidden);
    expect(trialBtns.length).toBeGreaterThan(0);
    trialBtns[0].click();
    await vi.advanceTimersByTimeAsync(500);
    expect(game.adRewards.activeTrial).not.toBeNull();
    expect(host.querySelector<HTMLElement>('.trial-pill')!.hidden).toBe(false);

    // 3. Order delivery banner optional +60 bonus button.
    const coinsBefore = game.progress.coins;
    game.bus.emit('customer:delivered', {
      order: { ...game.customerOrders.currentOrder, id: 'ord-test-1' },
      result: { accepted: true, grade: 'S', score: 100, rewardCoins: 100, tipCoins: 10, rewardZen: 20, matchedCriteria: [], missedCriteria: [] },
    });
    const bonusBtn = host.querySelector<HTMLButtonElement>('.ad-bonus-btn')!;
    expect(bonusBtn).toBeTruthy();
    bonusBtn.click();
    await vi.advanceTimersByTimeAsync(500);
    expect(game.progress.coins).toBe(coinsBefore + 100 + AD_ORDER_BONUS_COINS);
    ads.dispose();
  });

  it('hides all ad UI controls cleanly when ads are disabled (Web target)', () => {
    const host = mockDom();
    const game = new GameEngine();
    const webSdk = createGameSdk({
      gameId: 'taba-squishy-lab', platform: new WebPlatformAdapter(), cloud: new LocalCloudProvider(),
      defaultRemoteConfig: { adsEnabled: false },
    });
    const ads = new RewardedAdService({ engine: game, sdk: webSdk, setAdActive: vi.fn(), flushSave: vi.fn() });
    const hud = new HudView(host, game, {
      ads, onLocked: vi.fn(), onOpenShop: vi.fn(), onUserGesture: vi.fn(), onToggleCraft: vi.fn(),
      onOpenShowcase: vi.fn(), onOpenShare: vi.fn(), onOpenSettings: vi.fn(), onQuickSnapshot: vi.fn(),
    });
    hud.start();
    const shop = new ShopGachaModal(host, game, ads);
    shop.open('gacha');
    expect(host.querySelector<HTMLButtonElement>('.ad-reward-btn')!.hidden).toBe(true);
    shop.open('shop');
    expect(Array.from(host.querySelectorAll<HTMLButtonElement>('.ad-trial-btn')).every(b => b.hidden)).toBe(true);
    game.bus.emit('customer:delivered', {
      order: { ...game.customerOrders.currentOrder, id: 'ord-web-1' },
      result: { accepted: true, grade: 'S', score: 100, rewardCoins: 100, tipCoins: 10, rewardZen: 20, matchedCriteria: [], missedCriteria: [] },
    });
    expect(host.querySelector('.ad-bonus-btn')).toBeNull();
    ads.dispose();
  });
});
