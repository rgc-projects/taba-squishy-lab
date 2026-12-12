import type { GameEngine } from '../core/GameEngine';
import { TOY_CATALOG } from '../core/data/toys';
import { button, pressed, shellPicker, tools, toyLabel } from './controls';

interface Actions {
  onToggleCraft(): void;
  onQuickSnapshot(): void;
  onOpenShowcase(): void;
  onOpenSettings(): void;
  onUserGesture(): void;
}

export class HudView {
  readonly root = document.createElement('div');
  private readonly toasts = document.createElement('div');
  private readonly updates: (() => void)[] = [];
  private readonly order = document.createElement('section');
  private readonly bottom = document.createElement('div');
  private readonly craft: HTMLButtonElement;
  private readonly zen = document.createElement('strong');
  private readonly coins = document.createElement('strong');
  private readonly count = document.createElement('span');
  private readonly recoat: HTMLButtonElement;

  constructor(parent: HTMLElement, private engine: GameEngine, actions: Actions) {
    this.root.className = 'hud-layer';
    this.root.addEventListener('click', actions.onUserGesture, true);
    const top = document.createElement('div');
    top.className = 'hud-top';
    const status = document.createElement('div');
    status.className = 'hud-status';
    const wallet = document.createElement('div');
    wallet.className = 'wallet glass';
    wallet.append(this.zen, this.coins);
    this.order.className = 'order-card glass';
    this.order.innerHTML = `
      <div><span>当前订单</span><strong></strong><b></b></div>
      <p></p><div class="track"><i></i></div>`;
    this.order.addEventListener('animationend', () => this.order.classList.remove('completed'));
    status.append(wallet, this.order);
    const nav = document.createElement('nav');
    nav.className = 'hud-actions';
    this.craft = button('🧪 DIY工坊', actions.onToggleCraft, 'primary');
    const showcase = button('🏺 展示架', actions.onOpenShowcase, 'glass');
    this.count.className = 'count';
    showcase.append(this.count);
    const reset = button('✨ 复原', () => engine.resetShape(), 'glass');
    reset.title = '复原形状 (R)';
    const settings = button('⚙️', actions.onOpenSettings, 'glass');
    settings.setAttribute('aria-label', '设置');
    nav.append(this.craft, button('📸 收藏', actions.onQuickSnapshot, 'glass'), showcase, reset, settings);
    top.append(status, nav);

    this.bottom.className = 'hud-bottom';
    this.root.append(top, this.bottom);
    this.toasts.className = 'toast-host';
    this.toasts.setAttribute('role', 'status');
    parent.append(this.root, this.toasts);

    const row = document.createElement('div');
    row.className = 'tool-row';
    const bar = document.createElement('div');
    bar.className = 'tool-bar glass';
    for (const [id, name] of tools) {
      const tool = button(name, () => engine.setTool(id));
      bar.append(tool);
      this.updates.push(() => pressed(tool, engine.tool === id));
    }

    const toggles = document.createElement('div');
    toggles.className = 'quick-toggles glass';
    for (const [key, name] of [
      ['holdShape', '🫧 慢回弹'], ['bagEnabled', '🛍️ 密封袋'], ['shellEnabled', '🍬 脆糖壳'],
    ] as const) {
      const toggle = button(name, () => engine.updateRecipe({ [key]: !engine.recipe[key] }));
      toggles.append(toggle);
      this.updates.push(() => {
        const active = engine.recipe[key];
        pressed(toggle, active);
        if (key === 'holdShape') {
          const label = active ? '🧊 保形' : name;
          if (toggle.textContent !== label) toggle.textContent = label;
          toggle.title = active ? '切换为慢回弹' : '切换为永久保形';
        }
      });
    }
    this.recoat = button('🍯 补糖壳', () => engine.recoatShell());
    toggles.append(this.recoat);
    row.append(bar, toggles);
    const shelf = document.createElement('div');
    shelf.className = 'toy-dock glass';
    for (const toy of TOY_CATALOG) {
      const item = button('', () => engine.selectToy(toy.id));
      item.innerHTML = toyLabel(toy);
      item.title = toy.subtitle;
      shelf.append(item);
      this.updates.push(() => {
        const active = toy.id === engine.selectedToyId;
        if (active && item.getAttribute('aria-pressed') !== 'true') {
          shelf.scrollLeft = item.offsetLeft + (item.offsetWidth - shelf.clientWidth) / 2;
        }
        pressed(item, active);
      });
    }
    const flavors = shellPicker(engine, true);
    this.updates.push(flavors.sync);
    this.bottom.append(flavors.row, row, shelf);

    const { bus } = engine;
    bus.on('mode:changed', this.syncMode);
    bus.on('toy:changed', this.syncTools);
    bus.on('diy:updated', this.syncTools);
    bus.on('tool:changed', this.syncTools);
    bus.on('progress:coins', this.syncWallet);
    bus.on('progress:zen', this.syncWallet);
    bus.on('progress:level_up', ({ zenLevel, bonusCoins }) =>
      this.showToast(`🌸 Zen 等级升至 Lv.${zenLevel} · 金币 +${bonusCoins}`));
    bus.on('order:progress', this.syncOrder);
    bus.on('order:completed', ({ def }) => {
      this.order.classList.add('completed');
      this.showToast(`✓ ${def.title} · 金币 +${def.rewardCoins}`);
    });
    bus.on('showcase:updated', ({ showcase }) => this.syncCount(showcase.length));
    bus.on('shell:shatter', this.syncShell);
    bus.on('shell:reset', this.syncShell);
    bus.on('shell:perfect_shatter', ({ bonusCoins }) =>
      this.showToast(`🍬 完美破壳 · 金币 +${bonusCoins}`));
    bus.on('craft:completed', ({ creation }) => this.showToast(`✨ ${creation.name} 已收入展示架`));
    this.syncAll();
  }

  private syncMode = () => {
    const craft = this.engine.mode === 'craft';
    this.bottom.inert = craft;
    this.bottom.classList.toggle('is-hidden', craft);
    pressed(this.craft, craft);
    if (!craft) this.syncTools();
  };

  private syncShell = () => {
    this.recoat.hidden = !this.engine.recipe.shellEnabled || this.engine.shell.getShatteredRatio() <= 0;
  };

  private syncTools = () => {
    this.updates.forEach(update => update());
    this.syncShell();
  };

  private syncWallet = () => {
    const p = this.engine.progress;
    this.zen.textContent = `🌸 Zen Lv.${p.zenLevel}`;
    this.zen.title = `${Math.floor(p.zenPoints)} / ${p.getZenForNextLevel()}`;
    this.coins.textContent = `🪙 ${p.coins}`;
  };

  private syncOrder = () => {
    const p = this.engine.progress;
    const def = p.getCurrentOrderDef();
    const value = p.activeOrder.progress;
    const title = this.order.querySelector('strong')!;
    if (title.textContent !== def.title) {
      title.textContent = def.title;
      this.order.querySelector('p')!.textContent = def.hint;
    }
    const label = this.order.querySelector('b')!;
    const text = `${Math.floor(value)} / ${def.targetCount}`;
    if (label.textContent !== text) label.textContent = text;
    this.order.querySelector('i')!.style.transform = `scaleX(${value / def.targetCount})`;
  };

  private syncCount(count: number) {
    this.count.textContent = String(count);
  }

  syncAll(): void {
    this.syncMode();
    this.syncWallet();
    this.syncOrder();
    this.syncCount(this.engine.showcase.length);
  }

  showToast(msg: string): void {
    const toast = document.createElement('div');
    toast.className = 'toast glass';
    toast.textContent = msg;
    if (this.toasts.childElementCount >= 3) this.toasts.firstElementChild?.remove();
    this.toasts.append(toast);
    window.setTimeout(() => toast.remove(), 2600);
  }
}
