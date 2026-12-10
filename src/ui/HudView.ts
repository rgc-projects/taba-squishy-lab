import { GLAZE_COLORS, TOY_CATALOG } from '../core/data/toys';
import type { GameEngine } from '../core/GameEngine';
import type { AddinKind, InteractionTool, ToyId } from '../core/types';

const TOY_ICONS: Record<ToyId, string> = {
  taba_paw: '🐾',
  crispy_berry: '🍓',
  slow_pudding: '🍮',
  boba_slime: '🫧',
  custom_bun: '🍡',
};

const ADDIN_OPTIONS: Array<{ id: AddinKind; label: string }> = [
  { id: 'none', label: '纯粹' },
  { id: 'glitter', label: '细闪' },
  { id: 'pearls', label: '珍珠' },
  { id: 'sprinkles', label: '糖珠' },
];

export class HudView {
  readonly root: HTMLDivElement;
  private toastHost: HTMLDivElement;

  private zenLevelEl!: HTMLElement;
  private zenFillEl!: HTMLElement;
  private coinEl!: HTMLElement;
  private orderTitleEl!: HTMLElement;
  private orderHintEl!: HTMLElement;
  private orderProgEl!: HTMLElement;
  private bagBtn!: HTMLButtonElement;
  private shellBtn!: HTMLButtonElement;
  private holdBtn!: HTMLButtonElement;
  private uploadBtn!: HTMLButtonElement;
  private fileInput!: HTMLInputElement;
  private softnessInput!: HTMLInputElement;

  private toyButtons = new Map<ToyId, HTMLButtonElement>();
  private swatchButtons = new Map<string, HTMLButtonElement>();
  private addinButtons = new Map<AddinKind, HTMLButtonElement>();
  private toolButtons = new Map<InteractionTool, HTMLButtonElement>();

  constructor(
    parent: HTMLElement,
    private engine: GameEngine,
    callbacks: {
      onOpenCodex: () => void;
      onOpenSettings: () => void;
      onUserGesture: () => void;
      onRefreshAppearance: () => void;
    },
  ) {
    this.root = document.createElement('div');
    this.root.className = 'hud-layer';

    this.toastHost = document.createElement('div');
    this.toastHost.className = 'toast-host';
    parent.appendChild(this.toastHost);

    this.root.innerHTML = `
      <div class="hud-top">
        <div class="hud-left-stack">
          <div class="zen-card">
            <span class="zen-badge" data-el="zen-level">治愈 Lv.1</span>
            <div class="zen-meter"><div class="zen-meter-fill" data-el="zen-fill"></div></div>
            <span class="coin-chip">🍬 <span data-el="coins">30</span></span>
          </div>
          <div class="order-pill">
            <div class="order-text">
              <span class="order-title" data-el="order-title">心愿 · 隔袋揉捏体验</span>
              <span class="order-hint" data-el="order-hint">套上透明 Taba 袋，尽情揉捏猫爪累计 4 秒</span>
            </div>
            <span class="order-progress" data-el="order-prog">0 / 4</span>
          </div>
        </div>
        <div class="hud-actions">
          <button type="button" class="icon-btn" data-action="reset">✨ 复原</button>
          <button type="button" class="icon-btn" data-action="codex">📖 图鉴</button>
          <button type="button" class="icon-btn" data-action="settings">⚙️ 设置</button>
        </div>
      </div>

      <div class="hud-bottom">
        <div class="floating-tools-row">
          <div class="tool-strip">
            <button type="button" class="tool-btn active" data-tool="knead">👆 多指揉捏</button>
            <button type="button" class="tool-btn" data-tool="pinch">🤏 双指对捏</button>
            <button type="button" class="tool-btn" data-tool="stretch">🧲 黏手拉扯</button>
            <button type="button" class="tool-btn" data-tool="orbit">🔄 观赏</button>
          </div>
          <button type="button" class="quick-pill" data-action="toggle-hold">🫧 慢回弹</button>
          <button type="button" class="quick-pill" data-action="toggle-bag">🛍️ 隔袋捏</button>
          <button type="button" class="quick-pill" data-action="toggle-shell">🍬 裹脆皮壳</button>
          <button type="button" class="quick-pill" data-action="upload-photo">🖼️ 印照片</button>
          <input type="file" accept="image/*" class="hidden-file-input" data-el="photo-input" />
        </div>

        <div class="dock-panel">
          <div class="toy-shelf" data-el="toy-shelf"></div>
          <div class="diy-row">
            <div class="diy-group" data-el="swatches">
              <span class="diy-label">色釉</span>
            </div>
            <div class="diy-group" data-el="addins">
              <span class="diy-label">配料</span>
            </div>
            <div class="diy-group">
              <span class="diy-label">软度</span>
              <input
                type="range"
                min="-0.45"
                max="0.45"
                step="0.05"
                value="0"
                class="softness-range"
                data-el="softness"
                aria-label="软硬度调节"
              />
            </div>
          </div>
        </div>
      </div>
    `;

    parent.appendChild(this.root);

    this.zenLevelEl = this.root.querySelector('[data-el="zen-level"]')!;
    this.zenFillEl = this.root.querySelector('[data-el="zen-fill"]')!;
    this.coinEl = this.root.querySelector('[data-el="coins"]')!;
    this.orderTitleEl = this.root.querySelector('[data-el="order-title"]')!;
    this.orderHintEl = this.root.querySelector('[data-el="order-hint"]')!;
    this.orderProgEl = this.root.querySelector('[data-el="order-prog"]')!;
    this.bagBtn = this.root.querySelector('[data-action="toggle-bag"]')!;
    this.shellBtn = this.root.querySelector('[data-action="toggle-shell"]')!;
    this.holdBtn = this.root.querySelector('[data-action="toggle-hold"]')!;
    this.uploadBtn = this.root.querySelector('[data-action="upload-photo"]')!;
    this.fileInput = this.root.querySelector('[data-el="photo-input"]')!;
    this.softnessInput = this.root.querySelector('[data-el="softness"]')!;

    this.populateShelf(callbacks.onUserGesture);
    this.populateDiyControls(callbacks.onUserGesture, callbacks.onRefreshAppearance);
    this.bindActions(callbacks);
    this.bindEngineEvents();
    this.syncAll();
  }

  private populateShelf(onGesture: () => void): void {
    const shelf = this.root.querySelector('[data-el="toy-shelf"]')!;
    for (const toy of TOY_CATALOG) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toy-chip';
      btn.dataset.toyId = toy.id;
      btn.innerHTML = `
        <span class="toy-chip-dot" style="background:${toy.material.baseColor}">${TOY_ICONS[toy.id]}</span>
        <span class="toy-chip-meta">
          <span class="toy-chip-name">${toy.name.split(' · ')[1] ?? toy.name}</span>
          <span class="toy-chip-tag">${toy.tag}</span>
        </span>
      `;
      btn.addEventListener('click', () => {
        onGesture();
        this.engine.selectToy(toy.id);
      });
      shelf.appendChild(btn);
      this.toyButtons.set(toy.id, btn);
    }
  }

  private populateDiyControls(onGesture: () => void, onRefreshAppearance: () => void): void {
    const swatchesHost = this.root.querySelector('[data-el="swatches"]')!;
    for (const color of GLAZE_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-btn';
      btn.title = color.name;
      btn.style.background = `linear-gradient(135deg, ${color.baseColor}, ${color.accentColor})`;
      btn.addEventListener('click', () => {
        onGesture();
        this.engine.updateDiy({ colorId: color.id });
        onRefreshAppearance();
      });
      swatchesHost.appendChild(btn);
      this.swatchButtons.set(color.id, btn);
    }

    const addinsHost = this.root.querySelector('[data-el="addins"]')!;
    for (const opt of ADDIN_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-pill';
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        onGesture();
        this.engine.updateDiy({ addin: opt.id });
        onRefreshAppearance();
      });
      addinsHost.appendChild(btn);
      this.addinButtons.set(opt.id, btn);
    }
  }

  private bindActions(callbacks: {
    onOpenCodex: () => void;
    onOpenSettings: () => void;
    onUserGesture: () => void;
  }): void {
    this.root.querySelector('[data-action="reset"]')!.addEventListener('click', () => {
      callbacks.onUserGesture();
      this.engine.resetToyPose();
      this.showToast('已抚平复原，焕然一新！', 'info');
    });

    this.root.querySelector('[data-action="codex"]')!.addEventListener('click', () => {
      callbacks.onUserGesture();
      callbacks.onOpenCodex();
    });

    this.root.querySelector('[data-action="settings"]')!.addEventListener('click', () => {
      callbacks.onUserGesture();
      callbacks.onOpenSettings();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      const tool = btn.dataset.tool as InteractionTool;
      this.toolButtons.set(tool, btn);
      btn.addEventListener('click', () => {
        callbacks.onUserGesture();
        this.engine.setTool(tool);
      });
    });

    this.holdBtn.addEventListener('click', () => {
      callbacks.onUserGesture();
      const next = !this.engine.diy.holdShape;
      this.engine.updateDiy({ holdShape: next });
      this.showToast(
        next ? '已切换「橡皮泥保形」：任意捏扁扯长都会保留造型！' : '已切换「慢回弹模式」：松手后柔和呼吸复原',
        'info',
      );
    });

    this.bagBtn.addEventListener('click', () => {
      callbacks.onUserGesture();
      const next = !this.engine.diy.bagEnabled;
      this.engine.updateDiy({ bagEnabled: next });
      this.showToast(next ? '已套上沙沙响的透明 Taba 袋' : '已拆掉外袋，裸感直捏！', 'info');
    });

    this.shellBtn.addEventListener('click', () => {
      callbacks.onUserGesture();
      // If shell is off or partially/fully shattered, coat a fresh crisp sugar shell!
      if (!this.engine.diy.shellEnabled || this.engine.shell.getShatteredCount() > 0) {
        this.engine.recoatShell();
      } else {
        this.engine.updateDiy({ shellEnabled: false });
        this.showToast('已卸下脆皮糖壳', 'info');
      }
    });

    this.uploadBtn.addEventListener('click', () => {
      callbacks.onUserGesture();
      this.fileInput.click();
    });

    this.fileInput.addEventListener('change', () => {
      const file = this.fileInput.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : null;
        if (!dataUrl) return;
        if (this.engine.selectedToyId !== 'custom_bun') {
          this.engine.selectToy('custom_bun');
        }
        this.engine.updateDiy({ customImageDataUrl: dataUrl });
        this.showToast('照片已印上软团子！快捏一捏试试~', 'success');
      };
      reader.readAsDataURL(file);
      this.fileInput.value = '';
    });

    this.softnessInput.addEventListener('input', () => {
      const val = parseFloat(this.softnessInput.value);
      this.engine.updateDiy({ softnessBias: val });
    });
  }

  private bindEngineEvents(): void {
    this.engine.bus.on('toy:changed', () => this.syncAll());
    this.engine.bus.on('diy:changed', () => this.syncAll());
    this.engine.bus.on('tool:changed', () => this.syncTool());
    this.engine.bus.on('shell:shatter', () => this.syncShellBtn());
    this.engine.bus.on('shell:recoated', () => this.syncShellBtn());
    this.engine.bus.on('zen:updated', () => this.syncZen());
    this.engine.bus.on('order:updated', () => this.syncOrder());
    this.engine.bus.on('toast:show', ({ message, tone }) => this.showToast(message, tone));
  }

  syncAll(): void {
    for (const [id, btn] of this.toyButtons) {
      btn.classList.toggle('active', id === this.engine.selectedToyId);
    }
    for (const [id, btn] of this.swatchButtons) {
      btn.classList.toggle('active', id === this.engine.diy.colorId);
    }
    for (const [id, btn] of this.addinButtons) {
      btn.classList.toggle('active', id === this.engine.diy.addin);
    }
    this.holdBtn.classList.toggle('on', this.engine.diy.holdShape);
    this.holdBtn.textContent = this.engine.diy.holdShape ? '🧊 保形泥 · 开' : '🫧 慢回弹';
    this.bagBtn.classList.toggle('on', this.engine.diy.bagEnabled);
    this.bagBtn.textContent = this.engine.diy.bagEnabled ? '🛍️ 隔袋捏 · 开' : '🛍️ 隔袋捏';
    this.softnessInput.value = String(this.engine.diy.softnessBias);
    this.syncShellBtn();
    this.syncTool();
    this.syncZen();
    this.syncOrder();
  }

  private syncShellBtn(): void {
    const enabled = this.engine.diy.shellEnabled;
    const shattered = this.engine.shell.getShatteredCount();
    this.shellBtn.classList.toggle('on', enabled);
    if (enabled && shattered > 0) {
      this.shellBtn.textContent = '🍬 重裹脆皮壳';
    } else if (enabled) {
      this.shellBtn.textContent = '🍬 脆皮壳 · 开';
    } else {
      this.shellBtn.textContent = '🍬 裹脆皮壳';
    }
  }

  private syncTool(): void {
    for (const [tool, btn] of this.toolButtons) {
      btn.classList.toggle('active', tool === this.engine.tool);
    }
  }

  private syncZen(): void {
    const { zenLevel, zenPoints, coins } = this.engine.progress;
    const needed = this.engine.progress.getZenForNextLevel(zenLevel);
    const pct = Math.max(0, Math.min(100, (zenPoints / needed) * 100));
    this.zenLevelEl.textContent = `治愈 Lv.${zenLevel}`;
    this.zenFillEl.style.width = `${pct.toFixed(1)}%`;
    this.coinEl.textContent = String(coins);
  }

  private syncOrder(): void {
    const def = this.engine.progress.getCurrentOrderDef();
    const prog = this.engine.progress.activeOrder.progress;
    this.orderTitleEl.textContent = `心愿 · ${def.title}`;
    this.orderHintEl.textContent = def.hint;
    const displayProg =
      def.targetType === 'squish_time' || def.targetType === 'bag_knead'
        ? `${prog.toFixed(1)}s / ${def.targetCount}s`
        : `${Math.floor(prog)} / ${def.targetCount}`;
    this.orderProgEl.textContent = displayProg;
  }

  showToast(message: string, tone: 'info' | 'success' | 'warm' = 'info'): void {
    const el = document.createElement('div');
    el.className = `toast-pill tone-${tone}`;
    el.textContent = message;
    this.toastHost.appendChild(el);
    window.setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      window.setTimeout(() => el.remove(), 260);
    }, 2400);
  }
}
