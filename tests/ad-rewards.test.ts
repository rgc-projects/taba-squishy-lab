import { afterEach, describe, expect, it, vi } from 'vitest';
import { TapTapPlatformAdapter } from '@rgc/game-kit/adapter/taptap';
import { WebPlatformAdapter } from '@rgc/game-kit/adapter/web';
import { WeChatPlatformAdapter } from '@rgc/game-kit/adapter/wechat';
import { LocalCloudProvider } from '@rgc/game-kit/cloud/local';
import { createGameSdk } from '@rgc/game-kit/sdk';
import { GameEngine } from '../src/core/GameEngine';
import {
  AD_DAILY_LIMITS, AD_GACHA_TOPUP_COINS, AD_MOLD_UNLOCK_VIEWS, AD_ORDER_BONUS_COINS,
  getRequiredUnlockViews,
} from '../src/core/systems/AdRewardSystem';
import { DAILY_REWARDS } from '../src/core/systems/EconomySystem';
import { createDefaultSave, decodeSaveCode, encodeSaveCode } from '../src/platform/ProgressStore';
import { RewardedAdService } from '../src/platform/RewardedAdService';
import { HudView } from '../src/ui/HudView';
import { ShopGachaModal } from '../src/ui/ShopGachaModal';
import rgcConfig from '../rgc.config';
import { mockDom } from './mock-dom';

function fakeMiniRuntime(outcome: { isEnded?: boolean; failShow?: boolean; defer?: boolean } = { isEnded: true }) {
  let closeCb: ((res?: { isEnded?: boolean }) => void) | undefined;
  let errorCb: ((err: unknown) => void) | undefined;
  let resolveDeferred: (() => void) | undefined;
  const load = vi.fn(async () => {});
  const show = vi.fn(async () => {
    if (outcome.failShow) throw Error('no fill');
    if (outcome.defer) {
      await new Promise<void>(resolve => { resolveDeferred = resolve; });
    }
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
    finishAd: () => { resolveDeferred?.(); },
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
  it('enforces daily caps, idempotency, zero order cooldown, daily double, free blind box, and midnight rollover', () => {
    let now = new Date(2026, 11, 19, 10, 0).getTime();
    const game = new GameEngine({ now: () => now });
    expect(game.exportSave()).toEqual(createDefaultSave());

    // 1. Daily double check-in grants 2x today's coins.
    const coins0 = game.progress.coins;
    expect(game.claimAdReward('req-daily-1', 'daily_double')).toBe(true);
    expect(game.progress.coins).toBe(coins0 + DAILY_REWARDS[0] * 2);
    expect(game.claimAdReward('req-daily-2', 'daily_double')).toBe(false);

    // 2. Free blind box draws 3/day sustainably without spending coins.
    expect(AD_DAILY_LIMITS.gacha_free).toBe(3);
    const coinsBeforeGacha = game.progress.coins;
    for (let i = 0; i < AD_DAILY_LIMITS.gacha_free; i++) {
      expect(game.claimAdReward(`req-gacha-${i}`, 'gacha_free')).toBe(true);
    }
    expect(game.claimAdReward('req-gacha-over', 'gacha_free')).toBe(false);
    expect(game.progress.coins).toBeGreaterThanOrEqual(coinsBeforeGacha);

    // 3. Order bonus: 6/day, zero cooldown, once per orderId.
    for (let i = 0; i < AD_DAILY_LIMITS.order_bonus; i++) {
      expect(game.claimAdReward(`req-ord-${i}`, 'order_bonus', { orderId: `ord-${i}` })).toBe(true);
    }
    expect(game.claimAdReward('req-ord-same', 'order_bonus', { orderId: 'ord-0' })).toBe(false);
    expect(game.claimAdReward('req-ord-over', 'order_bonus', { orderId: 'ord-over' })).toBe(false);
    expect(game.adRewards.getCooldownSec('order_bonus')).toBe(0);

    // SQ3 round-trip retains ad state.
    const saved = game.exportSave();
    expect(saved.ads).toBeDefined();
    const restored = new GameEngine({ now: () => now });
    restored.hydrateSave(decodeSaveCode(encodeSaveCode(saved)));
    expect(restored.adRewards.getRemaining('gacha_free')).toBe(0);
    expect(restored.adRewards.getRemaining('order_bonus')).toBe(0);
    expect(restored.adRewards.hasClaimed('req-daily-1')).toBe(true);

    // Next local day resets daily caps while keeping claimed requestId history.
    now = new Date(2026, 11, 20, 0, 1).getTime();
    expect(restored.adRewards.getRemaining('gacha_free')).toBe(AD_DAILY_LIMITS.gacha_free);
    expect(restored.adRewards.getRemaining('order_bonus')).toBe(AD_DAILY_LIMITS.order_bonus);
    expect(restored.adRewards.hasClaimed('req-daily-1')).toBe(true);
  });

  it('enforces Scheme C: 1-ad exclusive unlock for molds & themes, coin block & blind-box pool isolation on mini-games', () => {
    const now = new Date(2026, 11, 19, 10, 0).getTime();
    const game = new GameEngine({ now: () => now, seed: 42 });
    game.setAdExclusiveMode(true);
    expect(AD_MOLD_UNLOCK_VIEWS).toBe(1);
    expect(getRequiredUnlockViews('toy:butter_toast')).toBe(1);
    expect(getRequiredUnlockViews('theme:sakura_patisserie')).toBe(1);

    // 1. Ad-exclusive molds & themes cannot be bought with coins on mini-game channels.
    game.progress.grantCoins(2000);
    expect(game.buyShopItem('toy', 'butter_toast')).toBe(false);
    expect(game.buyShopItem('theme', 'sakura_patisserie')).toBe(false);
    expect(game.economy.isUnlocked('toy', 'butter_toast')).toBe(false);
    expect(game.economy.isUnlocked('theme', 'sakura_patisserie')).toBe(false);

    // 2. Coin categories (palette, addin, dish) cannot be ad-unlocked directly, only coin/blind-box.
    expect(game.adRewards.canShow('recipe_trial', { coins: 30, itemKey: 'palette:champagne_gold', itemUnlocked: false })).toBe(false);
    expect(game.adRewards.canShow('recipe_trial', { coins: 30, itemKey: 'addin:gold_leaf', itemUnlocked: false })).toBe(false);
    expect(game.adRewards.canShow('recipe_trial', { coins: 30, itemKey: 'dish:sakura_lace', itemUnlocked: false })).toBe(false);
    expect(game.buyShopItem('palette', 'champagne_gold')).toBe(true);

    // 3. Blind-box pool strictly excludes the 5 ad-exclusive molds & themes (only 10 remaining coin items + 1 bought = 11 total).
    const drawnKeys: string[] = [];
    for (let i = 0; i < 10; i++) {
      const res = game.drawBlindBox()!;
      expect(res.item).not.toBeNull();
      expect(['palette', 'addin', 'dish']).toContain(res.item!.category);
      drawnKeys.push(res.item!.key);
    }
    expect(new Set(drawnKeys).size).toBe(10);
    expect(game.economy.hasBlindBoxPrizes).toBe(false);
    // 11th draw (all coin items owned) hits jackpot instead of leaking ad-exclusive molds/themes.
    const jackpot = game.drawBlindBox()!;
    expect(jackpot.isDuplicateJackpot).toBe(true);
    expect(jackpot.item).toBeNull();
    // Free ad blind box hides once coin pool is exhausted.
    expect(game.adRewards.canShow('gacha_free', { coins: 0, hasBlindBoxPrizes: false })).toBe(false);

    // 4. 1 single rewarded ad permanently unlocks & equips a mold or switches a studio theme!
    expect(game.claimAdReward('req-mold-1', 'recipe_trial', { itemKey: 'toy:butter_toast' })).toBe(true);
    expect(game.economy.isUnlocked('toy', 'butter_toast')).toBe(true);
    expect(game.selectedToyId).toBe('butter_toast');
    expect(game.claimAdReward('req-theme-1', 'recipe_trial', { itemKey: 'theme:sakura_patisserie' })).toBe(true);
    expect(game.economy.isUnlocked('theme', 'sakura_patisserie')).toBe(true);
    expect(game.settings.visualProfile).toBe('sakura_patisserie');
  });
});

describe('Mini-program RewardedAdService (TapTap & WeChat vs Web)', () => {
  it('stays completely disabled on Web target and when mini-program adUnitIds are placeholders', () => {
    expect(rgcConfig.targets.web.defaultRemoteConfig?.adsEnabled).toBe(false);
    expect(rgcConfig.targets.taptap.ads?.rewardedDefault).toBe('1065042');
    const game = new GameEngine();
    const webSdk = createGameSdk({
      gameId: 'taba-squishy-lab', platform: new WebPlatformAdapter(), cloud: new LocalCloudProvider(),
      defaultRemoteConfig: { adsEnabled: true },
    });
    const webAds = new RewardedAdService({ engine: game, sdk: webSdk, setAdActive: vi.fn(), flushSave: vi.fn() });
    expect(webAds.enabled).toBe(false);
    expect(webAds.canShow('gacha_free')).toBe(false);
    webAds.dispose();

    const { runtime } = fakeMiniRuntime();
    const placeholderSdk = createGameSdk({
      gameId: 'taba-squishy-lab',
      platform: new TapTapPlatformAdapter({ runtimeProvider: () => runtime, allowWebMockFallback: false }),
      cloud: new LocalCloudProvider(),
      ads: { rewardedDefault: 'REPLACE_WITH_TAPTAP_REWARDED_PORTRAIT' },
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

    ads.schedulePreload();
    expect(load).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(load).toHaveBeenCalledOnce();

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

describe('UI placements for 4 sustainable mini-program rewarded slots', () => {
  it('shows free blind box, daily double, shop trial (without multi-button flicker), and delivery bonus', async () => {
    vi.useFakeTimers();
    const host = mockDom();
    const game = new GameEngine();
    const { runtime, finishAd } = fakeMiniRuntime({ isEnded: true, defer: true });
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

    // 1. Clicking one video unlock button must ONLY set loading text on THAT button, not siblings,
    // hide coin purchase buttons on the 5 ad-exclusive items (3 molds + 2 themes), and permanently unlock in 1 watch!
    const lockBadges = Array.from(host.querySelectorAll<HTMLElement>('.lock-price')).filter(b => !b.hidden);
    expect(lockBadges).toHaveLength(3);
    expect(lockBadges.every(b => b.textContent === '🎬 解锁')).toBe(true);

    shop.open('shop');
    const trialBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('.ad-trial-btn')).filter(b => !b.hidden);
    expect(trialBtns).toHaveLength(5);
    expect(trialBtns[0].textContent).toBe('🎬 看视频解锁');
    // Coin purchase button on ad-exclusive mold card must be hidden!
    const firstCardCoinBtn = trialBtns[0].parentElement!.querySelector('button') as HTMLButtonElement;
    expect(firstCardCoinBtn.hidden).toBe(true);
    const secondLabelBefore = trialBtns[1].textContent;
    trialBtns[0].click();
    expect(trialBtns[0].textContent).toBe('🎬 加载中…');
    expect(trialBtns[1].textContent).toBe(secondLabelBefore);
    expect(trialBtns[1].disabled).toBe(true);
    finishAd();
    await vi.advanceTimersByTimeAsync(500);
    expect(game.economy.isUnlocked('toy', 'butter_toast')).toBe(true);
    expect(game.selectedToyId).toBe('butter_toast');
    expect(shop.isOpen()).toBe(false);

    // 2. Always-available free blind box button in Gacha tab (3/day cap).
    shop.open('gacha');
    const freeDrawBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.ad-reward-btn')).find(b => !b.hidden)!;
    expect(freeDrawBtn.textContent).toContain('免费抽盲盒（今日 3/3）');
    freeDrawBtn.click();
    finishAd();
    await vi.advanceTimersByTimeAsync(500);
    expect(game.adRewards.getRemaining('gacha_free')).toBe(AD_DAILY_LIMITS.gacha_free - 1);
    expect(freeDrawBtn.textContent).toContain('免费抽盲盒（今日 2/3）');

    // 3. Daily check-in double reward button.
    shop.open('daily');
    const dailyDoubleBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.ad-reward-btn'))
      .find(b => !b.hidden && b.textContent?.includes('双倍领取'))!;
    expect(dailyDoubleBtn).toBeTruthy();
    const coinsBeforeDaily = game.progress.coins;
    dailyDoubleBtn.click();
    finishAd();
    await vi.advanceTimersByTimeAsync(500);
    expect(game.progress.coins).toBe(coinsBeforeDaily + DAILY_REWARDS[0] * 2);
    expect(dailyDoubleBtn.hidden).toBe(true);

    // 4. Order delivery banner optional +60 bonus button.
    const coinsBefore = game.progress.coins;
    game.bus.emit('customer:delivered', {
      order: { ...game.customerOrders.currentOrder, id: 'ord-test-1' },
      result: { accepted: true, grade: 'S', score: 100, rewardCoins: 100, tipCoins: 10, rewardZen: 20, matchedCriteria: [], missedCriteria: [] },
    });
    const bonusBtn = host.querySelector<HTMLButtonElement>('.ad-bonus-btn')!;
    expect(bonusBtn).toBeTruthy();
    bonusBtn.click();
    finishAd();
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
    expect(Array.from(host.querySelectorAll<HTMLButtonElement>('.ad-reward-btn')).every(b => b.hidden)).toBe(true);
    shop.open('shop');
    expect(Array.from(host.querySelectorAll<HTMLButtonElement>('.ad-trial-btn')).every(b => b.hidden)).toBe(true);
    shop.open('daily');
    expect(Array.from(host.querySelectorAll<HTMLButtonElement>('.ad-reward-btn')).every(b => b.hidden)).toBe(true);
    game.bus.emit('customer:delivered', {
      order: { ...game.customerOrders.currentOrder, id: 'ord-web-1' },
      result: { accepted: true, grade: 'S', score: 100, rewardCoins: 100, tipCoins: 10, rewardZen: 20, matchedCriteria: [], missedCriteria: [] },
    });
    expect(host.querySelector('.ad-bonus-btn')).toBeNull();
    ads.dispose();
  });
});
