import { portraitStudio } from './mock-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Mesh, MeshPhysicalMaterial } from 'three';
import { POSTCARD_STAMPS } from '../src/core/data/collection';
import { defaultRecipe, DISH_SKINS, savedRecipe } from '../src/core/data/toys';
import { GameEngine } from '../src/core/GameEngine';
import { localDayKey } from '../src/core/systems/EconomySystem';
import { decodeSaveCode, encodeSaveCode, migrateSaveData } from '../src/platform/ProgressStore';
import { DISH_SWATCHES, drawDishSurface } from '../src/render/ProceduralDishTextures';
import { VISUAL_PROFILES } from '../src/render/profiles/VisualProfileRegistry';
import { OrderCard } from '../src/ui/OrderCard';
import { renderPostcardPoster } from '../src/ui/PosterCardGenerator';
import { SettingsModal } from '../src/ui/SettingsModal';
import { SharePostcardModal } from '../src/ui/SharePostcardModal';
import { ShopGachaModal } from '../src/ui/ShopGachaModal';
import { mockDom } from './mock-dom';

afterEach(() => vi.unstubAllGlobals());

function canvasMock() {
  const addColorStop = vi.fn();
  const gradient = () => ({ addColorStop });
  const ctx = { save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(),
    beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn(), clip: vi.fn(), fillText: vi.fn(),
    lineTo: vi.fn(), moveTo: vi.fn(), quadraticCurveTo: vi.fn(), roundRect: vi.fn(), fillRect: vi.fn(),
    createRadialGradient: gradient, createLinearGradient: gradient, measureText: () => ({ width: 80 }) };
  const canvas = { width: 0, height: 0, getContext: () => ctx, toDataURL: vi.fn(() => 'data:image/png;base64,AA==') };
  return { ctx, canvas, addColorStop };
}

describe('Porcelain collection', () => {
  it('sells all five paid finishes, validates ownership, and preserves each selection through SQ3', () => {
    const game = new GameEngine();
    const changes = vi.fn();
    game.bus.on('dish:changed', changes);
    expect(DISH_SKINS.map(d => d.cost)).toEqual([0, 90, 130, 160, 110, 210]);
    expect(game.settings.dishSkin).toBe('ivory_gold');
    expect(game.economy.isUnlocked('dish', 'ivory_gold')).toBe(true);
    game.progress.coins = 700;
    for (const { id, cost } of DISH_SKINS.slice(1)) {
      const before = game.settings.dishSkin, balance = game.progress.coins;
      game.economy.setTrialKeys(['dish:' + id]);
      game.updateSettings({ dishSkin: id });
      expect(game.settings.dishSkin).toBe(before);
      expect(game.buyShopItem('dish', id)).toBe(true);
      expect(game.progress.coins).toBe(balance - cost);
      game.updateSettings({ dishSkin: id });
      expect(changes).toHaveBeenLastCalledWith({ dishSkin: id });
      const restored = new GameEngine();
      restored.hydrateSave(decodeSaveCode(encodeSaveCode(game.exportSave())));
      expect(restored.settings.dishSkin).toBe(id);
      expect(restored.exportSave()).toEqual(game.exportSave());
    }
    expect(changes).toHaveBeenCalledTimes(5);
    expect(game.progress.coins).toBe(0);
  });

  it('draws every paid dish once at 85 coins before any duplicate jackpot', () => {
    const game = new GameEngine();
    const keys = game.economy.getCatalog().filter(i => i.category !== 'dish').map(i => i.key);
    game.hydrateSave({ schemaVersion: 3, unlockedKeys: keys, coins: 425 });
    const drops = Array.from({ length: 5 }, () => game.drawBlindBox()!.item!.id);
    expect(drops.sort()).toEqual(DISH_SKINS.slice(1).map(d => d.id).sort());
    expect(game.economy.hasLockedItems).toBe(false);
    expect(game.progress.coins).toBe(0);
  });

  it('defaults old or invalid collection fields and drops unowned sandbox previews', () => {
    for (const schemaVersion of [1, 2, 3]) {
      expect(migrateSaveData({ schemaVersion })).toMatchObject({ settings: { dishSkin: 'ivory_gold' },
        dailySignatureClaimedDay: null, selectedStamp: 'none', unlockedStamps: [] });
    }
    const game = new GameEngine({ sandboxMode: true });
    game.updateSettings({ dishSkin: 'obsidian_gilt' });
    expect(game.settings.dishSkin).toBe('obsidian_gilt');
    expect(migrateSaveData(game.exportSave()).settings.dishSkin).toBe('ivory_gold');
    game.sandboxMode = false;
    expect(game.settings.dishSkin).toBe('ivory_gold');
    expect(migrateSaveData({ schemaVersion: 3, settings: { dishSkin: 'invalid' }, dailySignatureClaimedDay: '2025-02-29',
      unlockedStamps: [null, 'none', 'unknown', 'golden_paw', 'golden_paw'], selectedStamp: 'master_atelier' }))
      .toMatchObject({ settings: { dishSkin: 'ivory_gold' }, dailySignatureClaimedDay: null,
        unlockedStamps: ['golden_paw'], selectedStamp: 'none' });
  });

  it.each(DISH_SKINS)('paints $id with a balanced transform stack and a full glaze', ({ id }) => {
    const { ctx, addColorStop } = canvasMock();
    const profile = VISUAL_PROFILES.midnight_lofi;
    drawDishSurface(ctx as unknown as CanvasRenderingContext2D, 768, profile, id);
    expect(ctx.fillRect).toHaveBeenCalledWith(-384, -384, 768, 768);
    expect(ctx.save.mock.calls.length).toBe(ctx.restore.mock.calls.length);
    expect(ctx.stroke).toHaveBeenCalled();
    expect(addColorStop).toHaveBeenCalledWith(1, id === 'ivory_gold' ? profile.rim : DISH_SWATCHES[id].rim);
    if (id === 'celadon_crackle') expect(ctx.lineTo.mock.calls.length).toBeGreaterThan(200);
  });

  it('reuses the live plate in both captures, disposing only the replaced texture', () => {
    const { g, r } = portraitStudio();
    let material!: MeshPhysicalMaterial;
    r.scene.traverse(obj => {
      const mesh = obj as Mesh;
      if (mesh.geometry?.type === 'LatheGeometry' && (mesh.material as MeshPhysicalMaterial).map?.name.startsWith('ivory_gold')) {
        material = mesh.material as MeshPhysicalMaterial;
      }
    });
    const dispose = vi.spyOn(material.map!, 'dispose');
    g.updateSettings({ dishSkin: 'starry_cobalt' });
    const map = material.map!;
    expect(dispose).toHaveBeenCalledOnce();
    expect(map.name).toBe('starry_cobalt');
    expect(map.image).toMatchObject({ width: 768, height: 768 });
    g.updateSettings({ visualProfile: 'sakura_patisserie' });
    expect(r.captureThumbnail()).toContain('image/jpeg');
    expect(r.captureStudioPhoto()).toContain('image/png');
    expect(material.map).toBe(map);
    g.updateSettings({ dishSkin: 'ivory_gold' });
    expect(material.map?.name).toBe('ivory_gold:sakura_patisserie');
    r.dispose();
  });

  it('routes locked swatches to the shop and keeps both pickers in sync', () => {
    const host = mockDom(), game = new GameEngine(), shop = new ShopGachaModal(host, game);
    const modal = new SettingsModal(host, game, { onLocked: id => shop.open('shop', '', id),
      onSaveNow: vi.fn(), onImportSave: vi.fn(), onResetSave: vi.fn() });
    modal.open();
    const picker = host.querySelector('.dish-picker')!;
    expect(picker.querySelectorAll('.is-locked')).toHaveLength(5);
    const [ivory, sakura] = picker.querySelectorAll('button');
    sakura.click();
    expect(shop.isOpen() && !modal.isOpen()).toBe(true);
    expect(game.settings.dishSkin).toBe('ivory_gold');
    const card = [...host.querySelectorAll('article')].find(c => c.textContent!.includes('樱花蕾丝骨瓷盘'))!;
    const action = card.querySelector('button')!;
    expect(action.disabled).toBe(true);
    game.progress.grantCoins(60);
    action.click();
    expect(action.textContent).toBe('立即换盘');
    action.click();
    modal.open();
    expect(sakura.getAttribute('aria-pressed')).toBe('true');
    expect(sakura.querySelector('small')?.hidden).toBe(true);
    expect(action.textContent).toBe('使用中');
    ivory.click();
    modal.close();
    shop.open('shop');
    expect(action.textContent).toBe('立即换盘');
  });
});

function fulfill(game: GameEngine) {
  const order = game.customerOrders.currentOrder;
  expect(game.selectToy(order.requiredToyId)).toBe(true);
  const base = defaultRecipe(order.requiredToyId);
  game.updateRecipe({ paletteId: order.requiredPaletteId ?? base.paletteId,
    finish: order.requiredFinish ?? base.finish, addin: order.requiredAddin ?? base.addin,
    bagEnabled: order.requireBag ?? base.bagEnabled, shellEnabled: !!order.requireShellStyle,
    shellStyle: order.requireShellStyle ?? base.shellStyle });
  game.currentToySquishSec = order.requireSquishSec ?? 0;
  return game.deliverCustomerOrder();
}

describe('Daily signatures', () => {
  it('uses the local calendar even when no clock is injected into the engine', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2028, 11, 31, 23, 59));
      const game = new GameEngine();
      fulfill(game);
      expect(game.exportSave().dailySignatureClaimedDay).toBe('2028-12-31');
      vi.setSystemTime(new Date(2029, 0, 1));
      expect(game.customerOrders.currentOrder.isDailySignature).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('claims only on acceptance, pays 1.5× plus the normal tip and renews exactly at local midnight', () => {
    let time = new Date(2028, 1, 28, 23, 59, 59, 999).getTime();
    const now = () => time;
    const game = new GameEngine({ now });
    const order = game.customerOrders.currentOrder;
    expect(order).toMatchObject({ isDailySignature: true, rewardStampId: 'sakura_wax' });
    expect(game.deliverCustomerOrder().accepted).toBe(false);
    expect(game.exportSave()).toMatchObject({ dailySignatureClaimedDay: null, unlockedStamps: [] });
    const snapshot = vi.fn();
    game.bus.on('customer:delivered', () => snapshot(game.exportSave()));
    expect(fulfill(game)).toMatchObject({ accepted: true, grade: 'S', rewardCoins: order.baseRewardCoins * 1.5 + 10,
      tipCoins: 10, rewardZen: order.baseRewardZen * 1.5 });
    expect(snapshot).toHaveBeenCalledWith(expect.objectContaining({ dailySignatureClaimedDay: localDayKey(time),
      coins: 160, zenPoints: 33, unlockedStamps: ['sakura_wax'], selectedStamp: 'sakura_wax' }));
    const restored = new GameEngine({ now });
    restored.hydrateSave(decodeSaveCode(encodeSaveCode(game.exportSave())));
    expect(restored.exportSave()).toEqual(game.exportSave());
    expect(restored.customerOrders.currentOrder.isDailySignature).toBeFalsy();
    for (let i = 0; i < 8; i++) expect(restored.skipCustomerOrder().isDailySignature).toBeFalsy();
    time++;
    expect(restored.customerOrders.currentOrder).toMatchObject({ isDailySignature: true, rewardStampId: 'golden_paw' });
    fulfill(restored);
    expect(restored.exportSave()).toMatchObject({ dailySignatureClaimedDay: '2028-02-29',
      unlockedStamps: ['sakura_wax', 'golden_paw'], selectedStamp: 'sakura_wax' });
  });

  it('defers the signature for free, keeps its badge in sync and rewards an accepted partial match', () => {
    const host = mockDom(), game = new GameEngine();
    const card = new OrderCard(game);
    host.append(card.root);
    const tabs = host.querySelector('.order-tabs')!.querySelectorAll('button');
    tabs[1].click();
    expect(host.textContent).toContain('👑 今日招牌');
    expect(host.textContent).toContain('🎁 奖励限定邮戳');
    const save = game.exportSave();
    expect(game.skipCustomerOrder().isDailySignature).toBeFalsy();
    expect(host.querySelector('.signature-badge')).toBeNull();
    expect(game.exportSave()).toEqual(save);
    expect(fulfill(game).accepted).toBe(true);
    const vip = game.customerOrders.currentOrder;
    expect(vip.isDailySignature).toBe(true);
    game.selectToy(vip.requiredToyId);
    game.updateRecipe({ paletteId: vip.requiredPaletteId, shellEnabled: false });
    expect(game.deliverCustomerOrder()).toMatchObject({ accepted: true, grade: 'A', rewardCoins: 102, rewardZen: 28 });
    expect(game.exportSave().selectedStamp).toBe('sakura_wax');
    expect(host.querySelector('.stamp-reward')).toBeNull();
  });

  it('never repeats stamps, retains VIP rewards when complete and validates manual selections', () => {
    const date = new Date(2029, 3, 1, 12);
    const game = new GameEngine({ now: () => date.getTime() });
    const orders = game.customerOrders;
    expect(orders.selectStamp('master_atelier')).toBe(false);
    for (const stamp of POSTCARD_STAMPS) {
      expect(orders.currentOrder.rewardStampId).toBe(stamp.id);
      expect(fulfill(game).grade).toBe('S');
      expect(orders.selectedStamp).toBe(stamp.id);
      expect(orders.selectStamp('none')).toBe(true);
      date.setDate(date.getDate() + 1);
    }
    expect(orders.currentOrder.isDailySignature).toBe(true);
    expect(orders.currentOrder.rewardStampId).toBeUndefined();
    expect(fulfill(game).rewardCoins).toBe(130);
    expect(game.exportSave().unlockedStamps).toEqual(POSTCARD_STAMPS.map(s => s.id));
    expect(orders.selectStamp('master_atelier')).toBe(true);
    expect(game.exportSave().selectedStamp).toBe('master_atelier');
  });
});

function postcard() {
  const host = mockDom(), { canvas, ctx } = canvasMock();
  const create = document.createElement.bind(document);
  vi.stubGlobal('document', { ...document, createElement: (tag: string) => tag === 'canvas' ? canvas : create(tag) });
  return { host, ctx, canvas };
}

describe('Collectible seals', () => {
  it.each(POSTCARD_STAMPS)('prints $id on the 720×960 photo frame with embossed ring lettering', async ({ id }) => {
    const { ctx, canvas } = postcard();
    const options = { profile: 'cream_atelier' as const, name: '奶油', recipe: savedRecipe(defaultRecipe('taba_paw')),
      zenLevel: 3, photoDataUrl: null };
    await renderPostcardPoster({ ...options, stampId: 'none' });
    expect(ctx.arc).not.toHaveBeenCalled();
    await expect(renderPostcardPoster({ ...options, stampId: id })).resolves.toContain('image/png');
    expect(canvas).toMatchObject({ width: 720, height: 960 });
    expect(ctx.translate).toHaveBeenCalledWith(589, 153);
    expect(ctx.arc).toHaveBeenCalledWith(0, 0, 54, 0, Math.PI * 2);
    expect(ctx.fillText.mock.calls.map(([value]) => value).join('')).toContain('ATELIER V3· 限定邮戳');
    expect(ctx.restore.mock.calls.length).toBe(ctx.save.mock.calls.length);
  });

  it('only offers owned seals, reuses the original shot and persists the new selection', async () => {
    const { host, ctx } = postcard(), game = new GameEngine(), capturePhoto = vi.fn(() => null);
    const share = new SharePostcardModal(host, game, { capturePhoto, showToast: vi.fn(), shareNative: vi.fn() });
    const strip = host.querySelector<HTMLElement>('.postcard-stamps')!;
    share.openCurrent();
    expect(strip.hidden).toBe(true);
    share.close();
    fulfill(game);
    share.openCurrent();
    const choices = strip.querySelectorAll('button');
    expect(strip.hidden).toBe(false);
    expect(choices).toHaveLength(2);
    expect(choices[1].getAttribute('aria-pressed')).toBe('true');
    choices[0].click();
    expect(game.exportSave().selectedStamp).toBe('none');
    choices[1].click();
    expect(capturePhoto).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(ctx.arc).toHaveBeenCalled());
    expect(decodeSaveCode(encodeSaveCode(game.exportSave()))?.selectedStamp).toBe('sakura_wax');
  });
});
