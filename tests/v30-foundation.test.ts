import { encodeSaveCode as encodeRaw } from '@rgc/game-kit/core';
import { SyncCoordinator } from '@rgc/game-kit/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CRAFT_ORDERS } from '../src/core/data/orders';
import { GameEngine } from '../src/core/GameEngine';
import { localDayKey } from '../src/core/systems/EconomySystem';
import type { CustomerOrder, SaveDataV3 } from '../src/core/types';
import { createDefaultSave, decodeSaveCode, encodeSaveCode, migrateSaveData, ProgressStore } from '../src/platform/ProgressStore';
import { createSaveScheduler } from '../src/platform/SaveScheduler';
import { CraftWorkshopDrawer } from '../src/ui/CraftWorkshopDrawer';
import { HudView } from '../src/ui/HudView';
import { SettingsModal } from '../src/ui/SettingsModal';
import { mockDom } from './mock-dom';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const moldOnly: CustomerOrder = {
  id: 'one', customerName: '小桃', avatarEmoji: '🍑', quote: '要猫爪', requiredToyId: 'taba_paw',
  baseRewardCoins: 100, baseRewardZen: 25,
};

describe('Customer fulfillment', () => {
  it.each([false, true])('blocks 20 unchanged starter submissions (boot hydration: %s)', hydrate => {
    const game = new GameEngine();
    if (hydrate) game.hydrateSave(createDefaultSave());
    const order = game.customerOrders.currentOrder;
    const delivered = vi.fn();
    game.bus.on('customer:delivered', delivered);
    for (let i = 0; i < 20; i++) {
      expect(game.deliverCustomerOrder()).toMatchObject({ accepted: false, rewardCoins: 0, rewardZen: 0, tipCoins: 0 });
      expect(game.drawBlindBox()).toBeNull();
    }
    const paid = game.economy.getCatalog().filter(item => item.cost > 0);
    expect(paid).toHaveLength(16);
    expect(paid.filter(item => item.unlocked)).toHaveLength(0);
    expect(game.progress).toMatchObject({ coins: 30, zenPoints: 0 });
    expect(delivered).not.toHaveBeenCalled();
    expect(game.customerOrders.currentOrder).toBe(order);
    expect(game.customerOrders.completedCount).toBe(0);
  });

  it('rejects a wrong mold even at 75%, preserves trial time, and requires more than a mold when specified', () => {
    const game = new GameEngine();
    game.currentToySquishSec = 3;
    game.customerOrders.currentOrder = { ...moldOnly, requiredToyId: 'cloud_bear', requireBag: true,
      requiredFinish: 'milky_cream', requireSquishSec: 3 };
    expect(game.deliverCustomerOrder()).toMatchObject({ accepted: false, score: 75, grade: 'B', rewardCoins: 0 });
    expect(game.currentToySquishSec).toBe(3);
    game.customerOrders.currentOrder = { ...moldOnly, requireBag: false };
    expect(game.deliverCustomerOrder()).toMatchObject({ accepted: false, score: 50, rewardZen: 0 });
    game.customerOrders.currentOrder = { ...moldOnly };
    expect(game.deliverCustomerOrder()).toMatchObject({ accepted: true, score: 100, grade: 'S' });
    expect(game.customerOrders.completedCount).toBe(1);
  });

  it.each([
    ['B', 0, 50, 60, 15, 0], ['A', 1, 75, 85, 21, 0], ['S', 2, 100, 110, 25, 10],
  ] as const)('scales both rewards for grade %s', (grade, extras, score, rewardCoins, rewardZen, tipCoins) => {
    const game = new GameEngine();
    const order = { ...moldOnly, requireBag: true, requiredPaletteId: 'milk_cloud', requireSquishSec: 2.5 };
    game.customerOrders.currentOrder = order;
    if (extras >= 1) game.updateRecipe({ paletteId: 'milk_cloud' });
    if (extras === 2) game.currentToySquishSec = 2.5;
    const delivered = vi.fn();
    game.bus.on('customer:delivered', delivered);
    const result = game.deliverCustomerOrder();
    expect(result).toMatchObject({ accepted: true, grade, score, rewardCoins, rewardZen, tipCoins });
    expect(game.progress).toMatchObject({ coins: 30 + rewardCoins, zenPoints: rewardZen });
    expect(game.customerOrders.currentOrder).not.toBe(order);
    expect(delivered).toHaveBeenCalledExactlyOnceWith({ order, result });
  });
});

describe('Wish and calendar continuity', () => {
  it('restores order_paw_bag at 3/4 through SQ3 before publishing, then completes once', () => {
    const game = new GameEngine();
    game.progress.recordSquish(3, game.recipe, .2);
    const code = encodeSaveCode(game.exportSave());
    expect(code.startsWith('SQ3:')).toBe(true);
    const restored = new GameEngine();
    const progress = vi.fn();
    restored.bus.on('order:progress', progress);
    restored.hydrateSave(decodeSaveCode(code));
    const expected = { defId: 'order_paw_bag', progress: 3, completed: false };
    expect(restored.progress.activeOrder).toEqual(expected);
    expect(progress).toHaveBeenCalledExactlyOnceWith({ order: expected, def: restored.progress.getCurrentOrderDef() });
    restored.progress.recordSquish(1, restored.recipe, .2);
    expect(restored.progress.completedOrderIds).toEqual(['order_paw_bag']);
    expect(restored.exportSave()).toMatchObject({ activeOrderIndex: 1, activeOrderProgress: 0, coins: 65 });
  });

  it('defaults missing SQ1/2/3 progress to zero and bounds fractional progress to the selected target', () => {
    const old = createDefaultSave();
    delete old.activeOrderProgress;
    for (const schemaVersion of [1, 2, 3]) {
      const code = encodeRaw({ ...old, schemaVersion }, `SQ${schemaVersion}`);
      expect(decodeSaveCode(code)?.activeOrderProgress).toBe(0);
    }
    const game = new GameEngine();
    for (const [value, expected] of [[NaN, 0], [-2, 0], [3.5, 3.5], [999, 6]]) {
      game.hydrateSave({ ...old, activeOrderIndex: 1, activeOrderProgress: value });
      expect(game.progress.activeOrder.progress).toBe(expected);
      expect(game.progress.coins).toBe(30);
    }
  });

  it('ignores stale progress on a completed wish but restores progress when wishes cycle', () => {
    const game = new GameEngine();
    const save = { ...createDefaultSave(), activeOrderProgress: 3 };
    game.hydrateSave({ ...save, completedOrderIds: ['order_paw_bag'] });
    expect(game.progress.activeOrder.progress).toBe(0);
    game.hydrateSave({ ...save, completedOrderIds: CRAFT_ORDERS.map(o => o.id) });
    expect(game.progress.activeOrder.progress).toBe(3);
  });

  it('opens a new claim exactly at local midnight using an injected clock', () => {
    let now = new Date(2028, 2, 5, 23, 59, 59, 999).getTime();
    const game = new GameEngine({ now: () => now });
    expect(localDayKey(now)).toBe('2028-03-05');
    expect(game.claimDailyCheckIn()).toBe(true);
    expect(game.getDailyState()).toEqual({ streak: 1, lastClaimDay: '2028-03-05', canClaimToday: false });
    now++;
    expect(localDayKey(now)).toBe('2028-03-06');
    expect(game.getDailyState().canClaimToday).toBe(true);
    expect(game.claimDailyCheckIn()).toBe(true);
    expect(game.claimDailyCheckIn()).toBe(false);
    expect(game.economy.daily).toEqual({ streak: 2, lastClaimDay: '2028-03-06' });
  });
});

describe('Safe imports and local persistence', () => {
  it('allows bounded JPEG/PNG/WebP data URLs and keeps the creation when dropping bad thumbnails', () => {
    const recipe = createDefaultSave().activeRecipe;
    const valid = ['data:image/jpeg;base64,AA==', 'data:image/png;base64,QUJD',
      'data:image/webp;base64,' + 'A'.repeat(119_976)];
    const invalid = [valid[2] + 'AAAA', 'data:image/svg+xml;base64,AA==', 'data:image/png,AA==',
      'data:image/png;base64,', 'data:image/jpeg;base64,A===', 'data:image/png;base64,A!AA', 'https://example.org/'];
    const showcase = [...valid, ...invalid].map((thumbnailDataUrl, i) => ({ id: String(i), name: 'test', recipe, thumbnailDataUrl }));
    const loaded = migrateSaveData({ showcase });
    expect(loaded.showcase.map(item => item.thumbnailDataUrl)).toEqual([...valid, ...invalid.map(() => null)]);
  });

  it('rejects photos over 10 MiB before allocating a reader or image', () => {
    const host = mockDom(), game = new GameEngine(), showToast = vi.fn();
    const reader = vi.fn(), image = vi.fn();
    vi.stubGlobal('FileReader', reader);
    vi.stubGlobal('Image', image);
    new CraftWorkshopDrawer(host, game, { onCompleteCraft: vi.fn(), onLocked: vi.fn(), showToast });
    game.enterCraftMode();
    const input = [...host.querySelectorAll('input')].find(i => i.type === 'file')!;
    Object.assign(input, { files: [{ size: 10 * 1024 * 1024 + 1, type: 'image/png' }] });
    input.onchange!(new Event('change'));
    expect(showToast).toHaveBeenCalledWith('图片过大，请选择 10MB 以内的图片');
    expect(reader).not.toHaveBeenCalled();
    expect(image).not.toHaveBeenCalled();
  });

  it.each(['QuotaExceededError', 'SecurityError'])('warns instead of claiming success on %s', name => {
    const host = mockDom(), game = new GameEngine();
    const slots = new Map<string, string>();
    const setItem = vi.fn((key: string, value: string) => { slots.set(key, value); });
    vi.stubGlobal('localStorage', { getItem: (key: string) => slots.get(key) ?? null, setItem });
    const store = new ProgressStore();
    const modal = new SettingsModal(host, game, { onLocked: vi.fn(), onResetSave: vi.fn(), onImportSave: vi.fn(),
      onSaveNow: () => store.save(game.exportSave()) });
    modal.open();
    const save = [...host.querySelectorAll('button')].find(b => b.textContent === '立即保存')!;
    const status = host.querySelector('.save-tools')!.querySelector('p')!;
    save.click();
    expect(status.textContent).toBe('已保存到本机');
    setItem.mockImplementation(() => { throw new DOMException('blocked', name); });
    expect(store.save(game.exportSave())).toBe(false);
    save.click();
    expect(status.textContent).toBe('本机存储空间不足，请立即生成并复制 SQ3 存档码备份！');
    setItem.mockImplementation(() => {});
    game.progress.grantCoins(5);
    expect(store.save(game.exportSave())).toBe(false);
    expect(store.load().coins).toBe(30);
  });
});

function persistence() {
  const game = new GameEngine(), store = new ProgressStore();
  const save = vi.spyOn(store, 'save').mockReturnValue(true);
  const pull = vi.spyOn(SyncCoordinator.prototype, 'pullAndMerge').mockResolvedValue(true);
  const push = vi.spyOn(SyncCoordinator.prototype, 'push').mockResolvedValue(true);
  const dirty = vi.spyOn(SyncCoordinator.prototype, 'markDirty').mockImplementation(() => {});
  const cloud = store.createCloudSync({ readLocal: () => game.exportSave(), writeLocal: vi.fn() });
  const saves = createSaveScheduler(game, store, cloud);
  return { game, store, cloud, save, pull, push, dirty, saves };
}

describe('Safe cloud reconciliation and autosave', () => {
  it('blocks even forced uploads before, during and after failed pulls, then permits a successful retry', async () => {
    const { game, store, cloud, pull, push, saves, dirty } = persistence();
    game.progress.grantCoins(20);
    expect(await cloud.push({ force: true })).toBe(false);
    pull.mockResolvedValueOnce(false);
    const pulling = cloud.pullAndMerge();
    expect(await cloud.push()).toBe(false);
    expect(await pulling).toBe(false);
    expect(store.getCloudStatus()?.initialPullSucceeded).toBe(false);
    expect(await cloud.push({ manual: true, force: true })).toBe(false);
    await saves.tick();
    expect(push).not.toHaveBeenCalled();
    expect(dirty).not.toHaveBeenCalled();
    expect(await cloud.pullAndMerge()).toBe(true);
    expect(cloud.getCloudStatus().initialPullSucceeded).toBe(true);
    await saves.tick();
    expect(push).toHaveBeenCalledOnce();
    pull.mockRejectedValueOnce(new Error('offline'));
    await expect(cloud.pullAndMerge()).rejects.toThrow('offline');
    expect(await cloud.push()).toBe(false);
    expect(push).toHaveBeenCalledOnce();
  });

  it('debounces showcase changes for 900 ms and leaves idle ticks free of exports, writes and dirty marks', async () => {
    vi.useFakeTimers();
    const { game, cloud, save, push, dirty, saves } = persistence();
    await cloud.pullAndMerge();
    const snapshot = vi.spyOn(game, 'exportSave');
    await saves.tick();
    expect(snapshot).not.toHaveBeenCalled();
    game.saveCurrentToShowcase();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(200);
      game.pokeCenter();
    }
    vi.advanceTimersByTime(899);
    await saves.tick();
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(save.mock.calls[0][0]).toMatchObject({ showcase: [{ squishCount: 10 }] });
    await saves.tick();
    await saves.tick();
    expect(save).toHaveBeenCalledOnce();
    expect(snapshot).toHaveBeenCalledOnce();
    expect(dirty).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledOnce();
  });

  it('flushes final snapshots on critical events and lifecycle boundaries, cancelling pending timers', () => {
    vi.useFakeTimers();
    const { game, saves, save } = persistence();
    const latest = () => save.mock.calls.at(-1)![0] as SaveDataV3;
    game.saveCurrentToShowcase();
    game.claimDailyCheckIn('2028-01-02');
    expect(latest()).toMatchObject({ coins: 70, daily: { streak: 1 } });
    game.progress.grantCoins(200);
    game.buyShopItem('toy', 'butter_toast');
    expect(latest().unlockedKeys).toContain('toy:butter_toast');
    const draw = game.drawBlindBox()!;
    expect(latest().unlockedKeys).toContain(draw.item!.key);
    game.customerOrders.currentOrder = { ...moldOnly };
    game.deliverCustomerOrder();
    expect(latest()).toMatchObject({ customerCompletedCount: 1, coins: 175 });
    game.enterCraftMode();
    game.setCraftStep('package');
    game.completeCraftToShowcase();
    expect(latest()).toMatchObject({ stats: { totalCrafted: 1 }, coins: 185 });
    game.pokeCenter();
    saves.flush();
    expect(latest().showcase[0].squishCount).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(save).toHaveBeenCalledTimes(6);
  });

  it('retries a failed save at pause without serializing it every idle tick', async () => {
    const { game, saves, save } = persistence();
    save.mockReturnValueOnce(false);
    game.updateSettings({ masterVolume: .3 });
    await saves.tick();
    await saves.tick();
    expect(save).toHaveBeenCalledOnce();
    expect(saves.flush()).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('does not echo remote hydration and retains edits made during an upload', async () => {
    const { game, cloud, saves, save, push } = persistence();
    await cloud.pullAndMerge();
    saves.restore({ ...createDefaultSave(), coins: 58 }, true);
    await saves.tick();
    expect(save).toHaveBeenCalledOnce();
    expect(push).not.toHaveBeenCalled();
    game.updateSettings({ masterVolume: .1 });
    const uploading = saves.tick();
    game.updateRecipe({ bagEnabled: false });
    await uploading;
    await saves.tick();
    await saves.tick();
    expect(push).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(3);
    expect(save.mock.calls.at(-1)![0]).toMatchObject({ coins: 58, activeRecipe: { bagEnabled: false } });
  });
});

describe('Contextual onboarding', () => {
  it.each(['crack', 'shatter', 'dismiss'])('switches the single hint and remembers shell %s separately', action => {
    const host = mockDom(), game = new GameEngine();
    const hud = new HudView(host, game, {
      onLocked: vi.fn(), onOpenShop: vi.fn(), onUserGesture: vi.fn(), onToggleCraft: vi.fn(),
      onOpenShowcase: vi.fn(), onOpenShare: vi.fn(), onOpenSettings: vi.fn(), onQuickSnapshot: vi.fn(),
    });
    hud.start();
    expect(host.querySelectorAll('.gesture-hint')).toHaveLength(1);
    const hint = host.querySelector<HTMLElement>('.gesture-hint')!;
    expect(hint.textContent).toContain('单指或多指直接揉捏对捏，或切换拉扯，感受慢回弹与密封袋脆响');
    expect(hint.hidden).toBe(false);
    game.updateRecipe({ shellEnabled: true });
    expect(hint.textContent).toContain('连敲或按住 0.5s 咔嚓破壳 · 勺子也能敲碎');
    game.pokeCenter();
    expect(hint.hidden).toBe(false);
    expect(game.tutorial).toEqual({ gestureHintSeen: false, shellHintSeen: false });
    const pos = { x: 0, y: 1, z: 0 };
    if (action === 'crack') game.bus.emit('shell:crack', { pos, intensity: 1, plateId: 0,
      audioKind: 'choco', styleId: 'dark_chocolate' });
    else if (action === 'shatter') game.bus.emit('shell:shatter', { pos, normal: pos, plateId: 0, color: '#fff',
      audioKind: 'choco', styleId: 'dark_chocolate', shatteredCount: 1, totalPlates: 28 });
    else hint.querySelector('button')!.click();
    expect(hint.hidden).toBe(true);
    expect(game.tutorial).toEqual({ gestureHintSeen: false, shellHintSeen: true });
    game.updateRecipe({ shellEnabled: false });
    expect(hint.hidden).toBe(false);
    game.pokeCenter();
    expect(hint.hidden).toBe(true);
    game.updateRecipe({ shellEnabled: true });
    expect(hint.hidden).toBe(true);
    expect(game.exportSave().tutorial).toEqual({ gestureHintSeen: true, shellHintSeen: true });
  });
});
