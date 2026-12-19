import { encodeSaveCode as encodeRaw } from '@rgc/game-kit/core';
import { describe, expect, it, vi } from 'vitest';
import { defaultRecipe, savedRecipe, SHELL_STYLES } from '../src/core/data/toys';
import { GameEngine } from '../src/core/GameEngine';
import { EconomySystem, localDayKey } from '../src/core/systems/EconomySystem';
import type { CustomerOrder, LegacySaveDataV2, SaveDataV1, ShopItemDef } from '../src/core/types';
import { createDefaultSave, decodeSaveCode, encodeSaveCode, migrateSaveData, ProgressStore } from '../src/platform/ProgressStore';

const premium = {
  'toy:butter_toast': 120, 'toy:macaron_stack': 160, 'toy:jelly_bunny': 220,
  'palette:champagne_gold': 80, 'palette:emerald_melon': 80, 'palette:sunset_peach': 95, 'palette:obsidian_aurora': 110,
  'addin:gold_leaf': 90, 'addin:dried_petals': 110,
  'theme:sakura_patisserie': 100, 'theme:midnight_lofi': 140,
  'dish:sakura_lace': 90, 'dish:celadon_crackle': 130, 'dish:starry_cobalt': 160,
  'dish:gingham_picnic': 110, 'dish:obsidian_gilt': 210,
};

describe('Atelier collection', () => {
  it('starts with all originals, all shell styles and exactly 16 priced items', () => {
    const game = new GameEngine();
    const catalog = game.economy.getCatalog();
    const free = catalog.filter(item => item.unlocked);
    expect(free.map(i => i.key)).toEqual([
      'toy:taba_paw', 'toy:custard_pudding', 'toy:crystal_berry', 'toy:galaxy_slime', 'toy:cloud_bear', 'toy:waffle_biscuit',
      'palette:peach_sakura', 'palette:strawberry_candy', 'palette:caramel_custard', 'palette:nebula_soda',
      'palette:matcha_cream', 'palette:taro_velvet', 'palette:mango_jelly', 'palette:milk_cloud',
      'palette:blueberry_milk', 'palette:cocoa_waffle', 'addin:none', 'addin:holo_glitter', 'addin:boba_pearls',
      'addin:sugar_sprinkles', 'addin:star_charms', 'theme:cream_atelier', 'dish:ivory_gold',
    ]);
    expect(free.every(item => item.cost === 0 && item.rarity === 'classic')).toBe(true);
    const locked = catalog.filter(item => !item.unlocked);
    expect(Object.fromEntries(locked.map(item => [item.key, item.cost]))).toEqual(premium);
    for (const item of locked) {
      expect(item.name).toBeTruthy();
      const limited = item.category === 'palette' || ['starry_cobalt', 'obsidian_gilt'].includes(item.id);
      expect(item.rarity).toBe(limited ? 'limited' : 'rare');
    }
    for (const style of SHELL_STYLES) {
      game.updateRecipe({ shellStyle: style.id, shellEnabled: true });
      expect(game.shell.styleId).toBe(style.id);
    }
    expect(game.exportSave().unlockedKeys).toEqual(createDefaultSave().unlockedKeys);
  });

  it('ignores locked IDs independently and applies the rest of a patch', () => {
    const game = new GameEngine();
    const changed = vi.fn();
    game.bus.on('profile:changed', changed);
    expect(game.selectToy('jelly_bunny')).toBe(false);
    game.updateRecipe({ toyId: 'macaron_stack', paletteId: 'sunset_peach', addin: 'gold_leaf', bagEnabled: false });
    expect(game.recipe).toEqual({ ...defaultRecipe('taba_paw'), bagEnabled: false });
    game.updateSettings({ visualProfile: 'sakura_patisserie', masterVolume: .2 });
    expect(game.settings).toMatchObject({ visualProfile: 'cream_atelier', masterVolume: .2 });
    expect(changed).not.toHaveBeenCalled();
    game.updateRecipe({ toyId: 'cloud_bear', addin: 'dried_petals', paletteId: 'obsidian_aurora' });
    expect(game.recipe).toEqual(defaultRecipe('cloud_bear'));
  });

  it('allows sandbox previews without granting purchases on V3 restore or showcase load', () => {
    const preview = new GameEngine({ sandboxMode: true });
    expect(preview.selectToy('jelly_bunny')).toBe(true);
    preview.updateRecipe({ paletteId: 'emerald_melon', addin: 'gold_leaf' });
    preview.updateSettings({ visualProfile: 'midnight_lofi' });
    expect(preview.recipe).toMatchObject({ toyId: 'jelly_bunny', paletteId: 'emerald_melon', addin: 'gold_leaf' });
    expect(preview.settings.visualProfile).toBe('midnight_lofi');
    const item = preview.saveCurrentToShowcase();
    const game = new GameEngine();
    game.hydrateSave(preview.exportSave());
    expect(game.loadShowcaseCreation(item.id)).toBe(false);
    expect(game.selectedToyId).toBe('taba_paw');
    expect(game.settings.visualProfile).toBe('cream_atelier');
    expect(game.exportSave().unlockedKeys).toEqual(createDefaultSave().unlockedKeys);
    preview.sandboxMode = false;
    expect(preview.recipe).toEqual(defaultRecipe('taba_paw'));
    expect(preview.settings.visualProfile).toBe('cream_atelier');
    expect(preview.loadShowcaseCreation(item.id)).toBe(false);
  });

  it('checks funds and ownership before spending and publishes successful purchases once', () => {
    const game = new GameEngine();
    const bought: ShopItemDef[] = [], deltas: number[] = [];
    game.bus.on('shop:unlocked', ({ item }) => bought.push(item));
    game.bus.on('progress:coins', ({ delta }) => deltas.push(delta));
    expect(game.buyShopItem('toy', 'butter_toast')).toBe(false);
    expect(game.buyShopItem('toy', 'constructor')).toBe(false);
    expect(game.buyShopItem('theme', 'cream_atelier')).toBe(false);
    expect(game.progress.coins).toBe(30);
    game.progress.coins = 390;
    expect(game.buyShopItem('toy', 'butter_toast')).toBe(true);
    expect(game.buyShopItem('toy', 'butter_toast')).toBe(false);
    expect(game.buyShopItem('palette', 'champagne_gold')).toBe(true);
    expect(game.buyShopItem('addin', 'gold_leaf')).toBe(true);
    expect(game.buyShopItem('theme', 'sakura_patisserie')).toBe(true);
    expect(deltas).toEqual([-120, -80, -90, -100]);
    expect(bought.map(item => item.unlocked)).toEqual([true, true, true, true]);
    expect(game.progress.coins).toBe(0);
    expect(game.selectToy('butter_toast')).toBe(true);
    game.updateRecipe({ paletteId: 'champagne_gold', addin: 'gold_leaf' });
    game.updateSettings({ visualProfile: 'sakura_patisserie' });
    expect(game.recipe).toMatchObject({ toyId: 'butter_toast', paletteId: 'champagne_gold', addin: 'gold_leaf' });
    expect(game.settings.visualProfile).toBe('sakura_patisserie');
  });

  it('preserves the active showcase item when an edit is entirely locked', () => {
    const game = new GameEngine();
    game.saveCurrentToShowcase();
    game.updateRecipe({ toyId: 'jelly_bunny', addin: 'gold_leaf' });
    game.pokeCenter();
    expect(game.showcase[0].squishCount).toBe(1);
  });

  it('prevents a nested shop action during the balance event from charging twice', () => {
    const game = new GameEngine();
    game.progress.coins = 240;
    game.bus.on('progress:coins', () => expect(game.buyShopItem('toy', 'butter_toast')).toBe(false));
    expect(game.buyShopItem('toy', 'butter_toast')).toBe(true);
    expect(game.progress.coins).toBe(120);
  });

  it('respects a refused debit for both purchases and draws', () => {
    const economy = new EconomySystem();
    const refuse = vi.fn(() => false), rng = vi.fn(() => .5);
    expect(economy.buyItem('toy', 'macaron_stack', 160, refuse)).toBe(false);
    expect(economy.drawBlindBox(85, refuse, rng)).toBeNull();
    expect(refuse.mock.calls).toEqual([[160], [85]]);
    expect(rng).not.toHaveBeenCalled();
    expect(economy.unlockedKeys.size).toBe(23);
  });

  it('charges 85 per new drop until the collection is full, then refunds 60 and grants 25 Zen', () => {
    const game = new GameEngine({ seed: 77 });
    const drawn = vi.fn();
    game.bus.on('gacha:drawn', drawn);
    game.progress.coins = 84;
    expect(game.drawBlindBox()).toBeNull();
    expect(game.progress.coins).toBe(84);
    expect(drawn).not.toHaveBeenCalled();
    const remaining = new Set(Object.keys(premium));
    game.progress.coins = 85 * (remaining.size + 1);
    for (let i = 0; i < Object.keys(premium).length; i++) {
      const result = game.drawBlindBox()!;
      expect(result).toMatchObject({ item: { unlocked: true }, isDuplicateJackpot: false, bonusCoins: 0, bonusZen: 0 });
      expect(remaining.delete(result.item!.key)).toBe(true);
      expect(game.economy.isUnlocked(result.item!.category, result.item!.id)).toBe(true);
      expect(game.progress.coins).toBe(85 * (remaining.size + 1));
    }
    expect(remaining.size).toBe(0);
    const jackpot = game.drawBlindBox();
    expect(jackpot).toEqual({ item: null, isDuplicateJackpot: true, bonusCoins: 60, bonusZen: 25 });
    expect(drawn).toHaveBeenCalledTimes(Object.keys(premium).length + 1);
    expect(drawn).toHaveBeenLastCalledWith(jackpot);
    expect(game.progress).toMatchObject({ coins: 60, zenPoints: 25 });
  });

  it('gives each mold three chances per four for each non-mold in a full prize pool', () => {
    const weights = new Map<string, number>();
    const total = Object.keys(premium).reduce((sum, key) => sum + (key.startsWith('toy:') ? 3 : 4), 0);
    for (let ticket = 0; ticket < total; ticket++) {
      const economy = new EconomySystem();
      const prize = economy.drawBlindBox(85, () => true, () => (ticket + .5) / total)!.item!;
      weights.set(prize.key, (weights.get(prize.key) ?? 0) + 1);
    }
    for (const key of Object.keys(premium)) expect(weights.get(key)).toBe(key.startsWith('toy:') ? 3 : 4);
  });
});

describe('Daily check-in', () => {
  it('uses the injected clock, rejects repeats and cycles after seven consecutive days', () => {
    const now = new Date(2028, 1, 26, 21);
    const game = new GameEngine({ now: () => now.getTime() });
    const claimed = vi.fn();
    game.bus.on('daily:claimed', claimed);
    const rewards = [40, 55, 70, 90, 110, 140, 200, 40];
    for (const [i, coins] of rewards.entries()) {
      const day = localDayKey(now.getTime());
      const before = game.progress.coins, zen = game.progress.zenPoints;
      expect(game.economy.getDailyState(day).canClaimToday).toBe(true);
      expect(game.claimDailyCheckIn()).toBe(true);
      expect(game.claimDailyCheckIn(day)).toBe(false);
      expect(game.progress.coins - before).toBe(coins);
      expect(game.progress.zenPoints).toBeGreaterThan(zen);
      expect(game.economy.getDailyState(day)).toEqual({ streak: i % 7 + 1, lastClaimDay: day, canClaimToday: false });
      expect(claimed).toHaveBeenLastCalledWith({ streak: i % 7 + 1, lastClaimDay: day, rewardCoins: coins,
        rewardZen: game.progress.zenPoints - zen });
      now.setDate(now.getDate() + 1);
    }
    expect(claimed).toHaveBeenCalledTimes(8);
  });

  it('resets after a gap and rejects invalid or earlier days without changing the save', () => {
    const game = new GameEngine();
    game.claimDailyCheckIn('2026-12-31');
    game.claimDailyCheckIn('2027-01-01');
    expect(game.economy.daily.streak).toBe(2);
    const before = game.exportSave();
    for (const day of ['2026-12-31', '2027-02-29', '2027-1-3', 'invalid', '']) {
      expect(game.claimDailyCheckIn(day)).toBe(false);
    }
    expect(game.exportSave()).toEqual(before);
    expect(game.claimDailyCheckIn('2027-01-03')).toBe(true);
    expect(game.economy.daily.streak).toBe(1);
    expect(game.progress.coins - before.coins).toBe(40);
  });
});

const brief: CustomerOrder = {
  id: 'sample', customerName: '脆皮狂热粉·糯糯', avatarEmoji: '🍫', quote: '请帮我试试手感！',
  requiredToyId: 'taba_paw', requiredPaletteId: 'milk_cloud', requiredFinish: 'milky_cream',
  requiredAddin: 'star_charms', requireBag: true, requireShellStyle: 'matcha_choco', requireSquishSec: 2.5,
  baseRewardCoins: 100, baseRewardZen: 25,
};

function knead(game: GameEngine, ticks: number) {
  game.beginFingerContact(1, { x: 0, y: 1.5, z: 0 }, { x: 0, y: -1, z: 0 });
  for (let i = 0; i < ticks; i++) game.stepFixed();
  game.endFingerContact(1);
}

describe('Unlimited customer orders', () => {
  it('rerolls indefinitely using only the current collection, including new purchases', () => {
    const game = new GameEngine({ seed: 33 });
    const ids = new Set<string>(), customers = new Set<string>(), requested = new Set<string>();
    const updated = vi.fn();
    game.bus.on('customer:updated', updated);
    for (let i = 0; i < 400; i++) {
      if (i === 100) {
        game.progress.coins = 290;
        game.buyShopItem('toy', 'butter_toast');
        game.buyShopItem('palette', 'champagne_gold');
        game.buyShopItem('addin', 'gold_leaf');
      }
      const previous = game.customerOrders.currentOrder;
      const order = game.skipCustomerOrder();
      expect(order.customerName).not.toBe(previous.customerName);
      expect(order.avatarEmoji && order.quote).toBeTruthy();
      expect(order.baseRewardCoins).toBeGreaterThanOrEqual(65);
      expect(order.baseRewardCoins).toBeLessThanOrEqual(125);
      expect(order.baseRewardZen).toBeGreaterThanOrEqual(18);
      expect(order.baseRewardZen).toBeLessThanOrEqual(35);
      const keys = [`toy:${order.requiredToyId}`];
      if (order.requiredPaletteId) keys.push(`palette:${order.requiredPaletteId}`);
      if (order.requiredAddin) keys.push(`addin:${order.requiredAddin}`);
      for (const key of keys) {
        expect(game.economy.unlockedKeys.has(key)).toBe(true);
        requested.add(key);
      }
      ids.add(order.id);
      customers.add(order.customerName);
    }
    expect(ids.size).toBe(400);
    expect(customers.size).toBeGreaterThanOrEqual(6);
    expect([...requested]).toEqual(expect.arrayContaining(['toy:butter_toast', 'palette:champagne_gold', 'addin:gold_leaf']));
    expect(updated).toHaveBeenCalledTimes(400);
    expect(game.customerOrders.completedCount).toBe(0);
    expect(game.progress).toMatchObject({ coins: 0, zenPoints: 0 });
  });

  it('reproduces seeded orders and keeps draw randomness independent of skipping', () => {
    const a = new GameEngine({ seed: 39 }), b = new GameEngine({ seed: 39 });
    a.progress.coins = b.progress.coins = 850;
    for (let i = 0; i < 15; i++) expect(a.skipCustomerOrder()).toEqual(b.skipCustomerOrder());
    for (let i = 0; i < 10; i++) {
      a.skipCustomerOrder();
      expect(a.drawBlindBox()).toEqual(b.drawBlindBox());
    }
  });

  it('lets every generated order earn S and adds a tip for testing a requested shell', () => {
    const game = new GameEngine({ seed: 24 });
    for (let i = 0; i < 100; i++) {
      const order = game.customerOrders.currentOrder;
      const recipe = defaultRecipe(order.requiredToyId);
      if (order.requiredPaletteId) recipe.paletteId = order.requiredPaletteId;
      if (order.requiredFinish) recipe.finish = order.requiredFinish;
      if (order.requiredAddin) recipe.addin = order.requiredAddin;
      if (order.requireBag !== undefined) recipe.bagEnabled = order.requireBag;
      if (order.requireShellStyle) {
        recipe.shellEnabled = true;
        recipe.shellStyle = order.requireShellStyle;
      }
      const result = game.customerOrders.evaluateDelivery(recipe, order.requireSquishSec ?? 0, 1);
      const multiplier = order.isDailySignature ? 1.5 : 1;
      expect(result).toMatchObject({ accepted: true, grade: 'S', score: 100, rewardZen: order.baseRewardZen * multiplier,
        rewardCoins: order.baseRewardCoins * multiplier + (order.requireShellStyle ? 15 : 10) });
      expect(game.customerOrders.currentOrder.id).not.toBe(order.id);
    }
    expect(game.exportSave().customerCompletedCount).toBe(100);
  });

  it('counts actual contact time once, resets it on selection and delivery, and pays an S tip', () => {
    const game = new GameEngine();
    game.customerOrders.currentOrder = { ...brief };
    knead(game, 30);
    expect(game.currentToySquishSec).toBeCloseTo(.5);
    game.selectToy('taba_paw');
    expect(game.currentToySquishSec).toBe(0);
    knead(game, 150);
    game.stepFixed();
    expect(game.currentToySquishSec).toBeCloseTo(2.5);
    game.updateRecipe({ paletteId: 'milk_cloud', addin: 'star_charms', shellEnabled: true, shellStyle: 'matcha_choco' });
    const before = game.exportSave(), delivered = vi.fn(), updated = vi.fn();
    game.bus.on('customer:delivered', delivered);
    game.bus.on('customer:updated', updated);
    const result = game.deliverCustomerOrder();
    expect(result).toMatchObject({ accepted: true, score: 100, grade: 'S', rewardCoins: 110, rewardZen: 25, missedCriteria: [] });
    expect(result.matchedCriteria).toHaveLength(7);
    expect(game.progress.coins - before.coins).toBe(110);
    expect(game.progress.zenPoints - before.zenPoints).toBeCloseTo(25);
    expect(game.currentToySquishSec).toBe(0);
    expect(game.customerOrders.completedCount).toBe(1);
    expect(game.customerOrders.currentOrder.id).not.toBe(brief.id);
    expect(delivered).toHaveBeenCalledWith({ order: brief, result });
    expect(updated).toHaveBeenCalledWith({ order: game.customerOrders.currentOrder });
  });

  it('awards A for five matches and reports a disabled shell and missing tactile test', () => {
    const game = new GameEngine();
    game.customerOrders.currentOrder = { ...brief };
    game.updateRecipe({ paletteId: 'milk_cloud', addin: 'star_charms', shellStyle: 'matcha_choco', shellEnabled: false });
    const result = game.deliverCustomerOrder();
    expect(result).toMatchObject({ accepted: true, grade: 'A', score: 71, rewardCoins: 85, rewardZen: 21 });
    expect(result.matchedCriteria).toHaveLength(5);
    expect(result.missedCriteria).toEqual([expect.stringContaining('脆糖壳'), expect.stringContaining('试捏手感')]);
    expect(game.progress).toMatchObject({ coins: 115, zenPoints: 21 });
  });

  it('keeps a completely missed order open without paying or emitting a delivery', () => {
    const game = new GameEngine();
    const order = game.customerOrders.currentOrder = { ...brief };
    game.selectToy('waffle_biscuit');
    const delivered = vi.fn(), updated = vi.fn();
    game.bus.on('customer:delivered', delivered);
    game.bus.on('customer:updated', updated);
    const result = game.deliverCustomerOrder();
    expect(result).toMatchObject({ accepted: false, grade: 'B', score: 0, rewardCoins: 0, tipCoins: 0,
      rewardZen: 0, matchedCriteria: [] });
    expect(result.missedCriteria).toHaveLength(7);
    expect(game.progress).toMatchObject({ coins: 30, zenPoints: 0 });
    expect(game.customerOrders.currentOrder).toBe(order);
    expect(game.customerOrders.completedCount).toBe(0);
    expect(delivered).not.toHaveBeenCalled();
    expect(updated).not.toHaveBeenCalled();
  });

  it('cannot fund any premium purchase by resubmitting the starter recipe 20 times', () => {
    const game = new GameEngine();
    const order = game.customerOrders.currentOrder;
    for (let i = 0; i < 20; i++) expect(game.deliverCustomerOrder().accepted).toBe(false);
    const paid = game.economy.getCatalog().filter(item => item.cost > 0);
    expect(paid).toHaveLength(16);
    for (const item of paid) expect(game.buyShopItem(item.category, item.id)).toBe(false);
    expect(game.progress.coins).toBe(30);
    expect(game.customerOrders.currentOrder).toBe(order);
    expect(game.economy.getCatalog().filter(item => item.cost && item.unlocked)).toHaveLength(0);
  });
});

function legacySave(): LegacySaveDataV2 {
  const { settings, stats } = createDefaultSave();
  return {
    schemaVersion: 2, coins: 312, zenLevel: 2, zenPoints: 12.5, stats,
    completedOrderIds: ['order_paw_bag'], activeOrderIndex: 1,
    settings: { ...settings, visualProfile: 'midnight_lofi' },
    activeRecipe: { ...savedRecipe(defaultRecipe('butter_toast')), paletteId: 'champagne_gold', addin: 'gold_leaf' },
    showcase: [{ id: 'favorite', name: '樱花兔', createdAt: 12, squishCount: 4, thumbnailDataUrl: null,
      recipe: { ...savedRecipe(defaultRecipe('jelly_bunny')), paletteId: 'sunset_peach', addin: 'dried_petals' } }],
  };
}

describe('SaveDataV3', () => {
  it('round-trips ownership, streak, tutorial flags, showcase and customer count through SQ3', () => {
    const game = new GameEngine();
    game.hydrateSave(createDefaultSave());
    const originalOrder = game.customerOrders.currentOrder;
    const tutorial = vi.fn();
    game.bus.on('tutorial:updated', tutorial);
    game.markTutorialSeen('shellHintSeen');
    game.markTutorialSeen('shellHintSeen');
    expect(tutorial).toHaveBeenCalledExactlyOnceWith({ tutorial: { shellHintSeen: true, gestureHintSeen: false } });
    game.customerOrders.currentOrder = { ...brief };
    expect(game.deliverCustomerOrder().accepted).toBe(true);
    game.claimDailyCheckIn('2026-12-12');
    game.claimDailyCheckIn('2026-12-13');
    expect(game.buyShopItem('toy', 'butter_toast')).toBe(true);
    game.selectToy('butter_toast');
    game.saveCurrentToShowcase('早安');
    const save = game.exportSave(), code = encodeSaveCode(save);
    expect(code.startsWith('SQ3:')).toBe(true);
    expect(save).toMatchObject({ schemaVersion: 3, customerCompletedCount: 1,
      daily: { streak: 2, lastClaimDay: '2026-12-13' }, tutorial: { shellHintSeen: true, gestureHintSeen: false } });
    expect(save.daily).not.toHaveProperty('canClaimToday');
    expect(decodeSaveCode(code)).toEqual(save);
    expect(decodeSaveCode(encodeRaw(save, 'SQ2'))).toEqual(save);
    const restored = new GameEngine();
    restored.hydrateSave(decodeSaveCode(code));
    expect(restored.customerOrders.currentOrder.id).not.toBe(originalOrder.id);
    expect(restored.claimDailyCheckIn('2026-12-13')).toBe(false);
    expect(restored.exportSave()).toEqual(save);
    restored.markTutorialSeen('gestureHintSeen');
    expect(save.tutorial.gestureHintSeen).toBe(false);
    expect(restored.claimDailyCheckIn('2026-12-14')).toBe(true);
    expect(restored.economy.daily.streak).toBe(3);
  });

  it('inherits SQ2 active and displayed items plus the existing theme exactly once', () => {
    const raw = legacySave();
    const save = decodeSaveCode(encodeRaw(raw, 'SQ2'))!;
    expect(save).toMatchObject({ ...raw, schemaVersion: 3, customerCompletedCount: 0,
      tutorial: { shellHintSeen: false, gestureHintSeen: false }, daily: { streak: 0, lastClaimDay: null } });
    expect(save.unlockedKeys).toEqual(expect.arrayContaining(['theme:midnight_lofi', 'toy:butter_toast',
      'toy:jelly_bunny', 'palette:champagne_gold', 'palette:sunset_peach', 'addin:gold_leaf', 'addin:dried_petals']));
    expect(save.unlockedKeys).toHaveLength(30);
    expect(migrateSaveData(save)).toEqual(save);
    const game = new GameEngine();
    game.hydrateSave(raw);
    expect(game.exportSave()).toEqual(save);
    expect(game.loadShowcaseCreation('favorite')).toBe(true);
    expect(game.recipe).toMatchObject(raw.showcase[0].recipe);
  });

  it('prioritizes the V2 storage slot over V1 and writes a recoverable V3 primary', () => {
    const slots = new Map([
      ['rgc_taba_squishy_lab_save_v1', JSON.stringify({ schemaVersion: 1, coins: 999 })],
      ['rgc_taba_squishy_lab_save_v2', JSON.stringify(legacySave())],
    ]);
    const store = new ProgressStore({
      getItem: key => slots.get(key) ?? null,
      setItem: (key, value) => { slots.set(key, value); },
      removeItem: key => { slots.delete(key); },
    });
    const save = store.load();
    expect(save).toEqual(migrateSaveData(legacySave()));
    const primary = 'rgc_taba_squishy_lab_save_v3';
    expect(JSON.parse(slots.get(primary)!).data).toEqual(save);
    store.save({ ...save, customerCompletedCount: 19 });
    expect(store.load().customerCompletedCount).toBe(19);
    slots.set(primary, '{');
    expect(store.load()).toEqual(save);
    expect(store.reset()).toEqual(createDefaultSave());
    expect(store.load()).toEqual(createDefaultSave());
  });

  it('accepts SQ1 aliases with a checksum or the legacy two-part format and rejects invalid codes', () => {
    const raw: SaveDataV1 = { schemaVersion: 1, coins: 61, selectedToyId: 'slow_pudding',
      settings: { visualProfile: 'sakura_candy' }, diy: { colorId: 'caramel_cheese', addin: 'glitter' } };
    const code = encodeRaw(raw, 'SQ1'), save = decodeSaveCode(code)!;
    expect(decodeSaveCode('SQ1:' + code.split(':')[2])).toEqual(save);
    expect(save).toMatchObject({ schemaVersion: 3, coins: 61, settings: { visualProfile: 'sakura_patisserie' },
      activeRecipe: { toyId: 'custard_pudding', paletteId: 'caramel_custard', addin: 'holo_glitter' } });
    expect(save.unlockedKeys).toContain('theme:sakura_patisserie');
    expect(save.unlockedKeys).not.toContain('theme:midnight_lofi');
    for (const invalid of [encodeRaw(raw, 'SQ3'), encodeRaw({ schemaVersion: 4 }, 'SQ2'),
      encodeRaw(legacySave(), 'SQ1'), 'SQ3:' + code.split(':')[2], code.replace(/:[a-f0-9]{8}:/, ':00000000:')]) {
      expect(decodeSaveCode(invalid)).toBeNull();
    }
  });

  it('discards malformed ownership, check-in dates, counts and tutorial values', () => {
    const save = migrateSaveData({ schemaVersion: 3, unlockedKeys: [null, 'theme:bad', 'toy:taba_paw', 'toy:taba_paw'],
      daily: { streak: 999, lastClaimDay: '2025-02-29' }, customerCompletedCount: -5,
      tutorial: { shellHintSeen: 'false', gestureHintSeen: 1 } });
    expect(save).toEqual(createDefaultSave());
  });
});
