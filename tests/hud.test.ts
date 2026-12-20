import { afterEach, expect, it, vi } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import { CRAFT_ORDERS } from '../src/core/data/orders';
import { HudView } from '../src/ui/HudView';
import { ShopGachaModal } from '../src/ui/ShopGachaModal';
import { CraftWorkshopDrawer } from '../src/ui/CraftWorkshopDrawer';
import { SettingsModal } from '../src/ui/SettingsModal';
import { mockDom } from './mock-dom';

afterEach(() => vi.unstubAllGlobals());

function studio() {
  const host = mockDom();
  const game = new GameEngine();
  const shop = new ShopGachaModal(host, game);
  const onLocked = () => shop.open('shop');
  const onZenChange = vi.fn();
  game.bus.on('cinema:changed', ({ enabled }) => onZenChange(enabled));
  const hud = new HudView(host, game, {
    onUserGesture: vi.fn(), onToggleCraft: () => game.enterCraftMode(),
    onOpenShowcase: vi.fn(), onQuickSnapshot: vi.fn(), onOpenSettings: vi.fn(),
    onOpenShop: () => shop.open(), onOpenShare: vi.fn(), onLocked,
  });
  const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
  const named = (text: string) => [...hud.root.querySelectorAll('button')].find(b => b.textContent === text)!;
  return { host, game, shop, hud, onZenChange, onLocked, find, named };
}

it('ignores the welcome poke, hides the hint in craft or Zen, then remembers the first squeeze', () => {
  const { hud, find, game, onZenChange } = studio();
  const hint = find('.gesture-hint');
  game.pokeCenter(.65);
  expect(hint.hidden).toBe(true);
  hud.start();
  expect(hint.hidden).toBe(false);
  expect(hint.textContent).toContain('单指或多指直接揉捏对捏');
  game.enterCraftMode();
  expect(hint.hidden).toBe(true);
  game.exitCraftMode();
  expect(hint.hidden).toBe(false);
  find('.cinema').click();
  expect(onZenChange).toHaveBeenCalledWith(true);
  expect(document.documentElement.dataset.zen).toBe('on');
  expect(hud.root.inert && hint.hidden).toBe(true);
  expect(document.activeElement).toBe(find('.zen-exit'));
  hud.showToast('hidden');
  expect(find('.toast-host').childElementCount).toBe(0);
  find('.zen-exit').click();
  expect(onZenChange).toHaveBeenLastCalledWith(false);
  expect(document.documentElement.dataset.zen).toBeUndefined();
  expect(hint.hidden || hud.root.inert).toBe(false);
  game.beginFingerContact(3, { x: 0, y: 1.5, z: 0 }, { x: 0, y: -1, z: 0 });
  expect(hint.hidden).toBe(true);
  game.hydrateSave(game.exportSave());
  expect(game.tutorial.gestureHintSeen && hint.hidden).toBe(true);
});

it('dismisses the hint manually and preserves a workshop step across cinema mode', () => {
  const { hud, find, game } = studio();
  hud.start();
  find('.gesture-hint').querySelector('button')!.click();
  expect(game.exportSave().tutorial.gestureHintSeen).toBe(true);
  game.enterCraftMode();
  game.setCraftStep('color');
  hud.setZen(true);
  hud.setZen(false);
  expect(game.mode).toBe('craft');
  expect(game.craftStep).toBe('color');
  expect(find('.hud-bottom').inert).toBe(true);
  game.exitCraftMode();
  expect(find('.gesture-hint').hidden).toBe(true);
});

it('updates the notification on claims, draws and purchases, and redirects locked dock choices', () => {
  const { hud, find, game, shop } = studio();
  hud.start();
  const gift = find('.shop-link');
  const badge = () => gift.classList.contains('has-badge');
  expect(badge()).toBe(true);
  gift.click();
  expect(find('#shop-panel-gacha').hidden).toBe(false);
  game.claimDailyCheckIn();
  expect(badge()).toBe(false);
  game.progress.grantCoins(15);
  expect(badge()).toBe(true);
  game.drawBlindBox();
  expect(badge()).toBe(false);
  shop.close();
  const chip = find('.toy-dock').querySelector<HTMLButtonElement>('.is-locked')!;
  const charge = chip.querySelector('small')!.textContent!;
  const item = game.economy.getCatalog().find(i => i.category === 'toy' && charge === '🔒 ' + i.cost)!;
  chip.click();
  expect(shop.isOpen() && !find('#shop-panel-shop').hidden).toBe(true);
  expect(game.selectedToyId).toBe('taba_paw');
  game.progress.grantCoins(2200);
  for (const locked of game.economy.getCatalog().filter(i => !i.unlocked)) game.buyShopItem(locked.category, locked.id);
  expect(game.progress.coins).toBeGreaterThan(85);
  expect(badge()).toBe(false);
  expect(chip.querySelector('small')!.hidden).toBe(true);
  shop.close();
  chip.click();
  expect(game.selectedToyId).toBe(item.id);
});

it('guards all paid choices in the workshop and settings without changing the active recipe or theme', () => {
  const { host, game, hud, shop, onLocked, find } = studio();
  hud.start();
  new CraftWorkshopDrawer(host, game, { onLocked, onCompleteCraft: vi.fn(), showToast: vi.fn() });
  game.enterCraftMode();
  const original = { ...game.recipe };
  game.progress.grantCoins(2000);
  for (const [step, group, category, count] of [
    ['mold', '.mold-grid', 'toy', 3], ['color', '.glaze-grid', 'palette', 4], ['addins', '.addin-grid', 'addin', 2],
  ] as const) {
    game.setCraftStep(step);
    const locked = find(group).querySelectorAll<HTMLButtonElement>('.is-locked');
    expect(locked).toHaveLength(count);
    for (const option of locked) {
      option.click();
      expect(shop.isOpen() && !find('#shop-panel-shop').hidden).toBe(true);
      expect(game.recipe).toEqual(original);
      const item = game.economy.getCatalog().find(i => i.category === category && option.textContent!.includes(i.name))!;
      game.buyShopItem(category, item.id);
      expect(option.querySelector('small')!.hidden).toBe(true);
      shop.close();
    }
  }
  const settings = new SettingsModal(host, game, { onLocked, onSaveNow: vi.fn(), onResetSave: vi.fn(), onImportSave: vi.fn() });
  settings.open();
  expect((find('textarea') as HTMLTextAreaElement).placeholder).toContain('SQ1/SQ2/SQ3');
  const themes = find('.themes').querySelectorAll<HTMLButtonElement>('.is-locked');
  expect(themes).toHaveLength(2);
  themes[0].click();
  expect(settings.isOpen()).toBe(false);
  expect(shop.isOpen()).toBe(true);
  expect(game.settings.visualProfile).toBe('cream_atelier');
});

it('defaults to customer mode on the eighth wish, still allows switching and restores that default', () => {
  const { game, hud, named } = studio();
  const ids = CRAFT_ORDERS.map(o => o.id);
  game.hydrateSave({ ...game.exportSave(), activeOrderIndex: 7, completedOrderIds: ids.slice(0, -1) });
  hud.syncAll();
  hud.start();
  expect(named('心愿').getAttribute('aria-pressed')).toBe('true');
  game.selectToy('waffle_biscuit');
  game.progress.recordSquish(6, game.recipe, .3);
  expect(named('委托').getAttribute('aria-pressed')).toBe('true');
  named('心愿').click();
  expect(named('委托').getAttribute('aria-pressed')).toBe('false');
  game.hydrateSave(game.exportSave());
  hud.syncAll();
  expect(named('委托').getAttribute('aria-pressed')).toBe('true');
});

it('offers inline help for a rejected delivery, clears it on eligibility and keeps skip free', () => {
  const { hud, game, named, find } = studio();
  hud.start();
  const order = game.customerOrders.currentOrder = {
    ...game.customerOrders.currentOrder, requiredToyId: 'cloud_bear', requireBag: true,
  };
  named('委托').click();
  const deliver = named('✨ 交付');
  expect(deliver.classList.contains('is-muted')).toBe(true);
  deliver.click();
  expect(find('.delivery-hint').textContent).toContain('云朵熊');
  expect(find('.rating-banner')).toBeNull();
  expect(game.customerOrders.currentOrder).toBe(order);
  game.selectToy('cloud_bear');
  game.updateRecipe({ bagEnabled: true });
  expect(deliver.classList.contains('is-muted')).toBe(false);
  expect(find('.delivery-hint')).toBeNull();
  expect(find('.order-card').textContent).toContain(order.quote);
  game.selectToy('taba_paw');
  deliver.click();
  named('↻').click();
  expect(find('.delivery-hint')).toBeNull();
  expect(game.customerOrders.currentOrder).not.toBe(order);
  expect(game.progress.coins).toBe(30);
});

it.each(['S', 'A', 'B'])('keeps live requirements and %s delivery payout in sync', grade => {
  const { hud, game, named, find } = studio();
  hud.start();
  named('委托').click();
  const previous = game.customerOrders.currentOrder.id;
  named('↻').click();
  expect(game.customerOrders.currentOrder.id).not.toBe(previous);
  game.customerOrders.currentOrder = {
    id: 'sample', customerName: '小桃', avatarEmoji: '🍑', quote: '试捏一下', requiredToyId: 'taba_paw',
    requiredAddin: 'gold_leaf', requireBag: true, requireSquishSec: .5, baseRewardCoins: 80, baseRewardZen: 20,
  };
  named('委托').click();
  const pills = find('.requirements');
  expect(pills.querySelectorAll('.matched')).toHaveLength(2);
  if (grade !== 'B') {
    game.beginFingerContact(1, { x: 0, y: 1.5, z: 0 }, { x: 0, y: -1, z: 0 });
    for (let i = 0; i < 30; i++) game.stepFixed();
    game.endFingerContact(1);
    expect(pills.textContent).toContain('✓ 试捏 0.5/0.5s');
  }
  if (grade === 'S') {
    game.progress.grantCoins(90);
    game.buyShopItem('addin', 'gold_leaf');
    game.updateRecipe({ addin: 'gold_leaf' });
    expect(pills.querySelectorAll('.matched')).toHaveLength(4);
  }
  const before = game.progress.coins;
  named('✨ 交付').click();
  const banner = find('.rating-banner');
  expect(banner.dataset.grade).toEqual(grade);
  expect(banner.textContent).toContain(({ S: '100', A: '75', B: '50' }[grade]) + ' 分');
  expect(banner.textContent).toContain('🍬 +' + (game.progress.coins - before));
  expect(banner.textContent!.includes('含小费 10')).toBe(grade === 'S');
  expect(game.customerOrders.completedCount).toEqual(1);
  expect(game.customerOrders.currentOrder.id).not.toBe('sample');
});
