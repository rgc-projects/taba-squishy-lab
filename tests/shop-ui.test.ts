import { afterEach, expect, it, vi } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import { BLIND_BOX_COST, DAILY_REWARDS } from '../src/core/systems/EconomySystem';
import { ShopGachaModal } from '../src/ui/ShopGachaModal';
import { mockDom } from './mock-dom';

afterEach(() => vi.unstubAllGlobals());

function setup(now?: () => number) {
  const host = mockDom();
  const engine = new GameEngine({ now });
  const modal = new ShopGachaModal(host, engine);
  const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
  const selection = () => ({
    toy: engine.selectedToyId, palette: engine.recipe.paletteId,
    addin: engine.recipe.addin, theme: engine.settings.visualProfile, dish: engine.settings.dishSkin,
  });
  return { host, engine, modal, button, selection };
}

it('opens at the lock destination, follows coin changes and enables use after buying', () => {
  const { host, engine, modal, button } = setup();
  modal.open('shop', '🔒 前往工坊商店或盲盒机解锁');
  expect(host.querySelector('.shop-notice')!.textContent).toContain('🔒');
  expect(button('#shop-tab-shop').getAttribute('aria-selected')).toBe('true');
  expect(host.querySelectorAll('article')).toHaveLength(16);
  const buy = button('#shop-panel-shop').querySelector('button')!;
  expect(buy.textContent).toBe('🍬 120 · 解锁');
  expect(buy.disabled).toBe(true);
  engine.progress.grantCoins(120 - engine.progress.coins);
  expect(buy.disabled).toBe(false);
  buy.click();
  expect(host.querySelector('.shop-balance')!.textContent).toBe('🍬 0');
  expect(host.querySelector('.shop-collection')!.textContent).toBe('已解锁 1 / 16');
  expect(buy.textContent).toBe('已拥有 · 使用');
  buy.click();
  expect(engine.selectedToyId).toBe('butter_toast');
  expect(modal.isOpen()).toBe(false);
});

it('applies each category directly inside the workshop without leaving the current step', () => {
  const { host, engine, modal, selection } = setup();
  engine.enterCraftMode();
  engine.setCraftStep('addins');
  engine.progress.grantCoins(2000);
  for (const item of engine.economy.getCatalog().filter(item => item.cost)) {
    modal.open('shop');
    const card = [...host.querySelectorAll('article')].find(node => node.textContent!.includes(item.name))!;
    const action = card.querySelector('button')!;
    action.click();
    expect(engine.economy.isUnlocked(item.category, item.id)).toBe(true);
    action.click();
    expect(selection()[item.category]).toBe(item.id);
    expect(modal.isOpen()).toBe(false);
    expect(engine.mode).toBe('craft');
    expect(engine.craftStep).toBe('addins');
  }
});

it('reveals 16 distinct prizes, applies the revealed item, then shows the jackpot', () => {
  const { host, engine, modal, button, selection } = setup();
  modal.open();
  const draw = button('#shop-panel-gacha').querySelector('button')!;
  expect(draw.disabled).toBe(true);
  engine.progress.grantCoins(17 * BLIND_BOX_COST);
  const won = new Set<string>();
  for (let n = 1; n <= 16; n++) {
    draw.click();
    const unlocked = engine.economy.getCatalog().filter(i => i.cost && i.unlocked && !won.has(i.key));
    expect(unlocked).toHaveLength(1);
    const [item] = unlocked;
    won.add(item.key);
    const card = host.querySelector('.gacha-reveal')!;
    expect(card.textContent).toContain(item.name);
    expect(card.textContent).toContain(item.rarity === 'rare' ? '稀有' : '限定');
    expect(card.querySelector('button')!.textContent).toBe(item.category === 'dish' ? '立即换盘' : '立即使用');
    card.querySelector('button')!.click();
    expect(selection()[item.category]).toBe(item.id);
    expect(modal.isOpen()).toBe(false);
    modal.open();
    expect(host.querySelector('.gacha-reveal')).toBeNull();
  }
  expect(draw.textContent).toContain('神秘大奖');
  draw.click();
  expect(host.querySelector('.gacha-reveal')!.textContent).toMatch(/神秘大奖.*\+60.*\+25/);
});

it('tracks a full check-in week and highlights day one again on the next UTC day', () => {
  let today = Date.UTC(2026, 11, 28);
  const { engine, modal, button, host } = setup(() => today);
  modal.open();
  button('#shop-tab-daily').click();
  const panel = button('#shop-panel-daily');
  expect(panel.hidden).toBe(false);
  expect(button('#shop-panel-gacha').hidden).toBe(true);
  const claim = panel.querySelector('button')!;
  const grid = host.querySelector('.daily-grid')!;
  for (const [index, reward] of DAILY_REWARDS.entries()) {
    expect(claim.disabled).toBe(false);
    expect(grid.children[index].getAttribute('aria-current')).toBe('date');
    expect(grid.children[index].textContent).toContain(`第${index + 1}天${reward}🍬`);
    const before = engine.progress.coins;
    claim.click();
    expect(claim.disabled).toBe(true);
    expect(claim.textContent).toBe('✓ 今日已领');
    expect(engine.progress.coins - before).toBe(reward);
    expect(grid.querySelectorAll('.collected')).toHaveLength(index + 1);
    today += 86_400_000;
    modal.sync();
  }
  expect(grid.children[0].getAttribute('aria-current')).toBe('date');
  expect(grid.textContent).not.toContain('✓ 已领');
  button('.close-button').click();
  expect(modal.isOpen()).toBe(false);
});
