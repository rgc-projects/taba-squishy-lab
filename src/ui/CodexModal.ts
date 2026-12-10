import { CRAFT_ORDERS, TOY_CATALOG } from '../core/data/toys';
import type { GameEngine } from '../core/GameEngine';

type CodexTab = 'toys' | 'orders' | 'stats';

export class CodexModal {
  private backdrop: HTMLDivElement;
  private bodyEl: HTMLDivElement;
  private titleEl: HTMLElement;
  private activeTab: CodexTab = 'toys';

  constructor(
    parent: HTMLElement,
    private engine: GameEngine,
  ) {
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'modal-backdrop hidden';
    this.backdrop.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="手作图鉴">
        <div class="modal-header">
          <h2 class="modal-title" data-el="title">手作图鉴</h2>
          <button type="button" class="modal-close" data-action="close" aria-label="关闭">✕</button>
        </div>
        <div class="modal-tabs">
          <button type="button" class="modal-tab active" data-tab="toys">捏捏清单</button>
          <button type="button" class="modal-tab" data-tab="orders">解压心愿</button>
          <button type="button" class="modal-tab" data-tab="stats">治愈记录</button>
        </div>
        <div class="modal-body" data-el="body"></div>
        <div class="modal-footer">
          <button type="button" class="btn-primary" data-action="close">回到桌面</button>
        </div>
      </div>
    `;

    this.bodyEl = this.backdrop.querySelector('[data-el="body"]')!;
    this.titleEl = this.backdrop.querySelector('[data-el="title"]')!;

    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });
    this.backdrop.querySelectorAll('[data-action="close"]').forEach((btn) => {
      btn.addEventListener('click', () => this.close());
    });
    this.backdrop.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.dataset.tab as CodexTab;
        this.backdrop.querySelectorAll('.modal-tab').forEach((t) => t.classList.remove('active'));
        btn.classList.add('active');
        this.renderBody();
      });
    });

    parent.appendChild(this.backdrop);
  }

  open(): void {
    this.renderBody();
    this.backdrop.classList.remove('hidden');
  }

  close(): void {
    this.backdrop.classList.add('hidden');
  }

  isOpen(): boolean {
    return !this.backdrop.classList.contains('hidden');
  }

  private renderBody(): void {
    const doneOrders = this.engine.progress.completedOrderIds.length;
    const totalPct = Math.round(((TOY_CATALOG.length + doneOrders) / (TOY_CATALOG.length + CRAFT_ORDERS.length)) * 100);
    this.titleEl.textContent = `手作图鉴 · 收录进度 ${totalPct}%`;

    if (this.activeTab === 'toys') {
      this.bodyEl.innerHTML = `<div class="codex-grid">${TOY_CATALOG.map(
        (t) => `
          <div class="codex-item">
            <div class="codex-item-head">
              <strong>${t.name}</strong>
              <span class="codex-tag">${t.tag}</span>
            </div>
            <div class="codex-desc">${t.subtitle}</div>
            <div class="codex-desc">${t.description}</div>
          </div>`,
      ).join('')}</div>`;
      return;
    }

    if (this.activeTab === 'orders') {
      this.bodyEl.innerHTML = CRAFT_ORDERS.map((o) => {
        const done = this.engine.progress.completedOrderIds.includes(o.id);
        return `
          <div class="setting-row">
            <div class="setting-info">
              <span class="setting-title">${done ? '✅ ' : '✨ '}${o.title}</span>
              <span class="setting-desc">${o.hint}</span>
            </div>
            <span class="codex-tag">${done ? '已完成' : `+${o.rewardCoins} 软糖币`}</span>
          </div>
        `;
      }).join('');
      return;
    }

    const s = this.engine.progress.stats;
    this.bodyEl.innerHTML = `
      <div class="setting-row">
        <div class="setting-info"><span class="setting-title">累计揉捏时长</span><span class="setting-desc">指尖放松总计时间</span></div>
        <strong>${s.totalSquishSec.toFixed(1)} 秒</strong>
      </div>
      <div class="setting-row">
        <div class="setting-info"><span class="setting-title">累计捏碎脆壳</span><span class="setting-desc">听清脆糖壳裂开与爆碎次数</span></div>
        <strong>${s.totalShellShatters} 块</strong>
      </div>
      <div class="setting-row">
        <div class="setting-info"><span class="setting-title">累计捏爆空气珠</span><span class="setting-desc">星空水晶泥爆珠连击记录</span></div>
        <strong>${s.totalBubblePops} 颗</strong>
      </div>
      <div class="setting-row">
        <div class="setting-info"><span class="setting-title">隔袋揉捏时长</span><span class="setting-desc">套袋沙沙解压时长</span></div>
        <strong>${s.bagKneadSec.toFixed(1)} 秒</strong>
      </div>
      <div class="setting-row">
        <div class="setting-info"><span class="setting-title">拉扯回弹次数</span><span class="setting-desc">黏手拉扯软体释放次数</span></div>
        <strong>${s.totalStretches} 次</strong>
      </div>
    `;
  }
}
