import { DISH_SKINS } from '../core/data/toys';
import type { GameEngine } from '../core/GameEngine';
import type { DishSkinId, InteractionTool, VisualProfileId } from '../core/types';
import { dishSwatch, paintDishSwatches } from './DishSwatch';
import { encodeSaveCode } from '../platform/ProgressStore';
import { VISUAL_PROFILE_LIST } from '../render/profiles/VisualProfileRegistry';
import { ambientPresets, button, pressed, segmentedPicker, sheet, shopLock, tools } from './controls';

interface Actions {
  onLocked(dish?: DishSkinId): void;
  onSaveNow(): boolean;
  onImportSave(code: string): boolean;
  onResetSave(): void;
}

export class SettingsModal {
  private readonly dialog: HTMLDialogElement;
  private readonly content: HTMLElement;
  private readonly fields: (() => void)[] = [];
  private readonly status = document.createElement('p');
  private readonly code = document.createElement('textarea');
  private readonly reset = button('重置进度', () => this.confirmReset(), 'danger');
  private timeout?: number;

  constructor(parent: HTMLElement, private engine: GameEngine, private actions: Actions) {
    const { dialog, header, content } = sheet(parent, '工坊设置', 'settings-sheet');
    this.dialog = dialog;
    this.content = content;
    const title = document.createElement('h2');
    title.textContent = '工坊设置';
    header.prepend(title);
    this.buildStudio();
    this.buildControls();
    this.buildSaves();
    dialog.onclose = () => this.disarm();
    dialog.addEventListener('click', event => {
      if (event.target !== this.reset) this.disarm();
    }, true);
    for (const event of ['settings:changed', 'shop:unlocked', 'gacha:drawn'] as const) {
      engine.bus.on(event, () => { if (dialog.open) this.sync(); });
    }
  }

  open(): void {
    this.status.textContent = '';
    this.code.value = '';
    this.sync();
    this.dialog.showModal();
    this.content.scrollTop = 0;
  }

  close() { this.dialog.close(); }
  isOpen() { return this.dialog.open; }
  sync() { this.fields.forEach(update => update()); }

  private section(title: string, className: string) {
    const heading = document.createElement('h3');
    heading.textContent = title;
    const section = document.createElement('section');
    section.className = className;
    this.content.append(heading, section);
    return section;
  }

  private buildStudio() {
    const option = (group: HTMLElement, title: string, preview: string,
      ...[key, id]: ['visualProfile', VisualProfileId] | ['dishSkin', DishSkinId]) => {
      const card = button('', () => this.engine.updateSettings({ [key]: id }));
      card.title = title;
      card.innerHTML = preview;
      const dish = key === 'dishSkin';
      this.fields.push(() => pressed(card, this.engine.settings[key] === id),
        shopLock(card, this.engine, dish ? 'dish' : 'theme', id, () => {
          this.close();
          this.actions.onLocked(dish ? id : undefined);
        }));
      group.append(card);
    };
    const themes = this.section('摄影棚主题', 'themes');
    for (const p of VISUAL_PROFILE_LIST) {
      const preview = `<span style="--dish:${p.dish};--table:${p.table};--rim:${p.rim};--back:${p.backdrop}"></span>`;
      option(themes, p.subtitle, preview + p.name, 'visualProfile', p.id);
    }
    const dishes = this.section('瓷盘样式', 'dish-picker');
    this.fields.push(() => paintDishSwatches(dishes, this.engine.settings.visualProfile));
    for (const { id, name } of DISH_SKINS) option(dishes, name, dishSwatch(id) + name, 'dishSkin', id);
  }

  private volumeControl(key: 'masterVolume' | 'asmrVolume' | 'ambientVolume', name: string) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', name: key, min: '0', max: '1', step: '0.01' });
    const value = document.createElement('output');
    input.oninput = () => this.engine.updateSettings({ [key]: input.valueAsNumber });
    this.fields.push(() => {
      input.valueAsNumber = this.engine.settings[key];
      value.value = Math.round(input.valueAsNumber * 100) + '%';
    });
    label.append(name, input, value);
    return label;
  }

  private buildControls() {
    const controls = this.section('声音与操作', 'preferences');
    const ambient = segmentedPicker('环境白噪音', 'ambient-presets', ambientPresets,
      () => this.engine.settings.ambientPreset, ambientPreset => this.engine.updateSettings({ ambientPreset }));
    const group = document.createElement('div');
    group.className = 'ambient-setting';
    group.append('环境白噪音', ambient.row);
    this.fields.push(ambient.sync);
    controls.append(this.volumeControl('masterVolume', '主音量'), this.volumeControl('asmrVolume', 'ASMR 音量'),
      group, this.volumeControl('ambientVolume', '氛围音量'));
    for (const [key, name] of [['hapticsEnabled', '触感反馈'], ['highQuality', '高画质 WebGL']] as const) {
      const label = document.createElement('label');
      label.textContent = name;
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.setAttribute('role', 'switch');
      toggle.onchange = () => this.engine.updateSettings({ [key]: toggle.checked });
      this.fields.push(() => { toggle.checked = this.engine.settings[key]; });
      label.append(toggle);
      controls.append(label);
    }
    const label = document.createElement('label');
    label.textContent = '默认工具';
    const select = document.createElement('select');
    for (const [id, name] of tools) select.add(new Option(name, id));
    select.onchange = () => this.engine.updateSettings({ defaultTool: select.value as InteractionTool });
    this.fields.push(() => { select.value = this.engine.settings.defaultTool; });
    label.append(select);
    controls.append(label);
  }

  private buildSaves() {
    const saves = this.section('离线存档 · SQ3', 'save-tools');
    this.code.placeholder = '生成 SQ3 存档码，或粘贴存档码导入（兼容 SQ1/SQ2/SQ3）';
    this.code.setAttribute('aria-label', 'SQ3 存档码，兼容 SQ1/SQ2/SQ3');
    this.code.spellcheck = false;
    this.code.rows = 2;
    this.code.oninput = () => { this.status.textContent = ''; };
    this.status.setAttribute('role', 'status');
    const generate = button('生成存档码', () => {
      this.code.value = encodeSaveCode(this.engine.exportSave());
      this.code.select();
      this.status.textContent = '已生成，存档码包含展示架缩略图';
    });
    const copy = button('复制', async () => {
      if (!this.code.value.trim()) generate.click();
      try {
        await navigator.clipboard.writeText(this.code.value);
        this.status.textContent = '存档码已复制';
      } catch {
        this.code.select();
        this.status.textContent = '请手动复制选中的存档码';
      }
    });
    const restore = button('导入存档', () => {
      if (!this.actions.onImportSave(this.code.value.trim())) {
        this.status.textContent = '存档码无效，请检查 SQ1/SQ2/SQ3 前缀和内容';
        return;
      }
      this.code.value = '';
      this.status.textContent = '已导入存档';
      this.sync();
    });
    const save = button('立即保存', () => {
      this.status.textContent = this.actions.onSaveNow() ? '已保存到本机'
        : '本机存储空间不足，请立即生成并复制 SQ3 存档码备份！';
    }, 'primary');
    const footer = document.createElement('footer');
    footer.append(this.reset, save);
    saves.append(this.code, generate, copy, restore, this.status, footer);
  }

  private disarm() {
    if (this.timeout === undefined) return;
    window.clearTimeout(this.timeout);
    this.timeout = undefined;
    this.reset.textContent = '重置进度';
    this.status.textContent = '';
  }

  private confirmReset() {
    if (this.timeout === undefined) {
      this.status.textContent = '将清空全部作品和进度，5 秒内再次点击确认';
      this.reset.textContent = '确认清空';
      this.timeout = window.setTimeout(() => this.disarm(), 5000);
      return;
    }
    this.disarm();
    this.actions.onResetSave();
    this.code.value = '';
    this.status.textContent = '已重置进度';
    this.sync();
  }
}
