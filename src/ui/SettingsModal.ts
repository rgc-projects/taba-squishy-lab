import type { GameEngine } from '../core/GameEngine';
import type { InteractionTool, VisualProfileId } from '../core/types';
import { decodeSaveCode, encodeSaveCode } from '../platform/ProgressStore';
import { VISUAL_PROFILE_LIST } from '../render/profiles/VisualProfileRegistry';

type SettingsTab = 'visual' | 'audio' | 'controls' | 'save';

export class SettingsModal {
  private backdrop: HTMLDivElement;
  private bodyEl: HTMLDivElement;
  private activeTab: SettingsTab = 'visual';
  private confirmReset = false;

  constructor(
    parent: HTMLElement,
    private engine: GameEngine,
    private callbacks: {
      onSaveNow: () => void;
      onResetSave: () => void;
      onImportSave: (code: string) => boolean;
    },
  ) {
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'modal-backdrop hidden';
    this.backdrop.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="设置">
        <div class="modal-header">
          <h2 class="modal-title">工坊设置</h2>
          <button type="button" class="modal-close" data-action="close" aria-label="关闭">✕</button>
        </div>
        <div class="modal-tabs">
          <button type="button" class="modal-tab active" data-tab="visual">画面</button>
          <button type="button" class="modal-tab" data-tab="audio">音频</button>
          <button type="button" class="modal-tab" data-tab="controls">操控</button>
          <button type="button" class="modal-tab" data-tab="save">存档与关于</button>
        </div>
        <div class="modal-body" data-el="body"></div>
        <div class="modal-footer">
          <button type="button" class="btn-primary" data-action="close">完成</button>
        </div>
      </div>
    `;

    this.bodyEl = this.backdrop.querySelector('[data-el="body"]')!;
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });
    this.backdrop.querySelectorAll('[data-action="close"]').forEach((btn) => {
      btn.addEventListener('click', () => this.close());
    });
    this.backdrop.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.dataset.tab as SettingsTab;
        this.confirmReset = false;
        this.backdrop.querySelectorAll('.modal-tab').forEach((t) => t.classList.remove('active'));
        btn.classList.add('active');
        this.renderBody();
      });
    });

    parent.appendChild(this.backdrop);
  }

  open(): void {
    this.confirmReset = false;
    this.renderBody();
    this.backdrop.classList.remove('hidden');
  }

  close(): void {
    this.backdrop.classList.add('hidden');
    this.callbacks.onSaveNow();
  }

  isOpen(): boolean {
    return !this.backdrop.classList.contains('hidden');
  }

  private renderBody(): void {
    const s = this.engine.settings;

    if (this.activeTab === 'visual') {
      this.bodyEl.innerHTML = `
        <div class="setting-info">
          <span class="setting-title">桌面灯光主题</span>
          <span class="setting-desc">一键切换不同光影氛围与护眼夜间模式</span>
        </div>
        <div class="profile-grid">
          ${VISUAL_PROFILE_LIST.map(
            (p) => `
              <button type="button" class="profile-card ${s.visualProfile === p.id ? 'active' : ''}" data-profile="${p.id}">
                <span class="profile-name">${p.name}</span>
                <span class="profile-sub">${p.subtitle}</span>
              </button>
            `,
          ).join('')}
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <span class="setting-title">高清渲染画质</span>
            <span class="setting-desc">关闭后降低像素分辨率，老旧手机更省电流畅</span>
          </div>
          <div class="setting-control">
            <button type="button" class="mini-pill ${s.highQuality ? 'active' : ''}" data-action="toggle-hq">
              ${s.highQuality ? '高清已开启' : '流畅节能'}
            </button>
          </div>
        </div>
      `;

      this.bodyEl.querySelectorAll<HTMLButtonElement>('[data-profile]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.engine.updateSettings({ visualProfile: btn.dataset.profile as VisualProfileId });
          this.renderBody();
        });
      });

      this.bodyEl.querySelector('[data-action="toggle-hq"]')!.addEventListener('click', () => {
        this.engine.updateSettings({ highQuality: !this.engine.settings.highQuality });
        this.renderBody();
      });
      return;
    }

    if (this.activeTab === 'audio') {
      this.bodyEl.innerHTML = `
        <div class="setting-row">
          <div class="setting-info">
            <span class="setting-title">主音量</span>
            <span class="setting-desc">调节整体声音大小</span>
          </div>
          <div class="setting-control">
            <input type="range" min="0" max="1" step="0.05" value="${s.masterVolume}" data-el="master-vol" />
            <span>${Math.round(s.masterVolume * 100)}%</span>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <span class="setting-title">ASMR 细节音量</span>
            <span class="setting-desc">硅胶黏连声、脆壳裂响、隔袋沙沙声与爆珠啵啵声</span>
          </div>
          <div class="setting-control">
            <input type="range" min="0" max="1" step="0.05" value="${s.asmrVolume}" data-el="asmr-vol" />
            <span>${Math.round(s.asmrVolume * 100)}%</span>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <span class="setting-title">触感震动反馈</span>
            <span class="setting-desc">支持震动马达的手机端将在破壳与爆珠时轻震</span>
          </div>
          <div class="setting-control">
            <button type="button" class="mini-pill ${s.hapticsEnabled ? 'active' : ''}" data-action="toggle-haptics">
              ${s.hapticsEnabled ? '已开启' : '已关闭'}
            </button>
          </div>
        </div>
      `;

      const masterInput = this.bodyEl.querySelector<HTMLInputElement>('[data-el="master-vol"]')!;
      masterInput.addEventListener('input', () => {
        this.engine.updateSettings({ masterVolume: parseFloat(masterInput.value) });
        masterInput.nextElementSibling!.textContent = `${Math.round(this.engine.settings.masterVolume * 100)}%`;
      });

      const asmrInput = this.bodyEl.querySelector<HTMLInputElement>('[data-el="asmr-vol"]')!;
      asmrInput.addEventListener('input', () => {
        this.engine.updateSettings({ asmrVolume: parseFloat(asmrInput.value) });
        asmrInput.nextElementSibling!.textContent = `${Math.round(this.engine.settings.asmrVolume * 100)}%`;
      });

      this.bodyEl.querySelector('[data-action="toggle-haptics"]')!.addEventListener('click', () => {
        this.engine.updateSettings({ hapticsEnabled: !this.engine.settings.hapticsEnabled });
        this.renderBody();
      });
      return;
    }

    if (this.activeTab === 'controls') {
      const tools: Array<{ id: InteractionTool; label: string }> = [
        { id: 'knead', label: '多指揉捏' },
        { id: 'pinch', label: '双指对捏' },
        { id: 'stretch', label: '黏手拉扯' },
        { id: 'orbit', label: '观赏视角' },
      ];
      this.bodyEl.innerHTML = `
        <div class="setting-row">
          <div class="setting-info">
            <span class="setting-title">默认上手手势</span>
            <span class="setting-desc">进入工坊时默认激活的触控/鼠标模式</span>
          </div>
          <div class="setting-control">
            ${tools
              .map(
                (t) =>
                  `<button type="button" class="mini-pill ${s.defaultTool === t.id ? 'active' : ''}" data-def-tool="${t.id}">${t.label}</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <span class="setting-title">操作指南（支持手机 5 指触控）</span>
            <span class="setting-desc">
              • 手机端：直接用 2~5 根手指同时对夹、揉捏、拉扯，已屏蔽系统缩放防误触。<br />
              • 电脑端：切换到「双指对捏」可用单个鼠标模拟左右对称拇指+食指夹扁挤鼓。<br />
              • 拖动瓷盘外空白区域可自由旋转观赏角度，点击「印照片」可上传任意图片。
            </span>
          </div>
        </div>
      `;

      this.bodyEl.querySelectorAll<HTMLButtonElement>('[data-def-tool]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.engine.updateSettings({ defaultTool: btn.dataset.defTool as InteractionTool });
          this.renderBody();
        });
      });
      return;
    }

    // Save & About tab
    const code = encodeSaveCode(this.engine.exportSave());
    this.bodyEl.innerHTML = `
      <div class="setting-info">
        <span class="setting-title">离线存档码导入与导出</span>
        <span class="setting-desc">复制下方存档码可备份进度，或在其它设备粘贴恢复</span>
      </div>
      <textarea class="save-code-box" data-el="save-code">${code}</textarea>
      <div class="setting-control">
        <button type="button" class="btn-secondary" data-action="copy-code">复制存档码</button>
        <button type="button" class="btn-secondary" data-action="import-code">导入文本框存档</button>
      </div>
      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-title">关于软软捏捏屋</span>
          <span class="setting-desc">版本 v1.0.0 · 专注真实体积软体手感与沉浸式 ASMR 疗愈体验</span>
        </div>
      </div>
      <div class="danger-zone">
        <div class="setting-info">
          <span class="setting-title">重置全部进度</span>
          <span class="setting-desc">${this.confirmReset ? '再次点击将清空软糖币、心愿与记录，无法撤销' : '清空本地存档并恢复默认设置'}</span>
        </div>
        <button type="button" class="btn-danger" data-action="reset-save">
          ${this.confirmReset ? '确认彻底清空' : '重置存档'}
        </button>
      </div>
    `;

    const textArea = this.bodyEl.querySelector<HTMLTextAreaElement>('[data-el="save-code"]')!;
    this.bodyEl.querySelector('[data-action="copy-code"]')!.addEventListener('click', () => {
      void navigator.clipboard?.writeText(textArea.value);
      this.engine.bus.emit('toast:show', { message: '已复制存档码到剪贴板', tone: 'success' });
    });

    this.bodyEl.querySelector('[data-action="import-code"]')!.addEventListener('click', () => {
      const ok = decodeSaveCode(textArea.value) !== null && this.callbacks.onImportSave(textArea.value);
      this.engine.bus.emit('toast:show', {
        message: ok ? '存档导入成功！' : '存档码格式无效，请检查完整复制',
        tone: ok ? 'success' : 'warm',
      });
      if (ok) this.renderBody();
    });

    this.bodyEl.querySelector('[data-action="reset-save"]')!.addEventListener('click', () => {
      if (!this.confirmReset) {
        this.confirmReset = true;
        this.renderBody();
        return;
      }
      this.confirmReset = false;
      this.callbacks.onResetSave();
      this.renderBody();
      this.engine.bus.emit('toast:show', { message: '已重置为初始状态', tone: 'info' });
    });
  }
}
