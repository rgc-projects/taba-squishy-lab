import type { GameEngine } from '../core/GameEngine';
import type { CraftStep } from '../core/types';
import { ADDIN_CATALOG, GLAZE_PALETTES, MATERIAL_FINISHES, TOY_CATALOG } from '../core/data/toys';
import { button, pressed, shellPicker, shopLock, toyLabel } from './controls';

const steps = [
  ['mold', '模具'], ['color', '调色'], ['addins', '配料'], ['package', '封层'],
] as const;

interface Actions {
  onLocked(): void;
  onCompleteCraft(name: string): void;
  showToast(message: string): void;
}

async function photoDecal(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片');
  const image = new Image();
  image.src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reader.onabort = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
  await image.decode();
  const { naturalWidth: w, naturalHeight: h } = image;
  if (!w || !h) throw new Error('无法解码');
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 512 / Math.max(w, h));
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法绘制');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

export class CraftWorkshopDrawer {
  readonly root = document.createElement('section');
  private readonly fields: (() => void)[] = [];
  private readonly tabs = new Map<CraftStep, HTMLButtonElement>();
  private readonly name = document.createElement('input');
  private readonly body = document.createElement('div');
  private readonly prev: HTMLButtonElement;
  private readonly next: HTMLButtonElement;
  private readonly tryNow: HTMLButtonElement;
  private readonly complete: HTMLButtonElement;
  private requestId = 0;

  constructor(parent: HTMLElement, private engine: GameEngine, private actions: Actions) {
    this.root.className = 'workshop-drawer glass';
    this.root.setAttribute('aria-label', 'DIY工坊');
    const header = document.createElement('header');
    const close = button('✕', () => engine.exitCraftMode(), 'close-button');
    close.setAttribute('aria-label', '关闭工坊');
    for (const [index, [id, label]] of steps.entries()) {
      const tab = button('', () => engine.setCraftStep(id));
      tab.innerHTML = `<b>${index + 1}</b> ${label}`;
      this.tabs.set(id, tab);
      header.append(tab);
    }
    header.append(close);
    this.body.className = 'craft-body';
    this.buildMolds();
    this.buildGlazes();
    this.buildAddins();
    this.buildPackaging();
    const footer = document.createElement('footer');
    this.prev = button('‹ 上一步', () => this.move(-1));
    this.next = button('下一步 ›', () => this.move(1), 'primary');
    this.tryNow = button('直接试捏', () => engine.exitCraftMode());
    this.complete = button('✨ 脱模收入展示架', () => actions.onCompleteCraft(this.name.value.trim()), 'primary');
    footer.append(this.prev, this.tryNow, this.complete, this.next);
    this.root.append(header, this.body, footer);
    parent.append(this.root);
    engine.bus.on('mode:changed', this.syncMode);
    engine.bus.on('craft:step_changed', this.syncStep);
    engine.bus.on('diy:updated', this.syncRecipe);
    engine.bus.on('shop:unlocked', this.syncRecipe);
    engine.bus.on('gacha:drawn', this.syncRecipe);
    engine.bus.on('toy:changed', () => {
      this.cancelUpload();
      this.syncRecipe();
    });
    this.syncMode();
  }

  private group(id: CraftStep, className: string) {
    const group = document.createElement('div');
    group.dataset.step = id;
    group.className = className;
    this.body.append(group);
    return group;
  }

  private choice(group: HTMLElement, label: string, choose: () => void, active: () => boolean) {
    const chip = button(label, choose);
    group.append(chip);
    this.fields.push(() => pressed(chip, active()));
    return chip;
  }

  private buildMolds() {
    const molds = this.group('mold', 'mold-grid');
    const finishes = this.group('mold', 'finish-grid');
    for (const toy of TOY_CATALOG) {
      const chip = this.choice(molds, '', () => this.engine.updateRecipe({ toyId: toy.id }),
        () => this.engine.selectedToyId === toy.id);
      chip.innerHTML = toyLabel(toy);
      this.fields.push(shopLock(chip, this.engine, 'toy', toy.id, this.actions.onLocked));
    }
    for (const { id, name } of MATERIAL_FINISHES) {
      this.choice(finishes, name, () => this.engine.updateRecipe({ finish: id }),
        () => this.engine.recipe.finish === id);
    }
  }

  private buildGlazes() {
    const glazes = this.group('color', 'glaze-grid');
    for (const { id, name, baseColor, accentColor } of GLAZE_PALETTES) {
      const chip = this.choice(glazes, name, () => this.engine.updateRecipe({ paletteId: id }),
        () => this.engine.recipe.paletteId === id);
      chip.title = name;
      const bead = document.createElement('i');
      bead.style.background = `linear-gradient(135deg, ${baseColor} 52%, ${accentColor} 52%)`;
      chip.prepend(bead);
      this.fields.push(shopLock(chip, this.engine, 'palette', id, this.actions.onLocked));
    }
    this.buildPourBar();
  }

  private buildPourBar() {
    const { engine } = this;
    const bar = this.group('color', 'ritual-bar');
    const hold = document.createElement('button');
    hold.type = 'button';
    hold.className = 'pour-hold primary';
    hold.textContent = '🫧 长按灌胶成形';
    const meter = document.createElement('div');
    meter.className = 'pour-meter';
    meter.setAttribute('role', 'progressbar');
    meter.setAttribute('aria-label', '灌胶进度');
    const fill = document.createElement('i');
    fill.className = 'pour-fill';
    const status = document.createElement('span');
    status.className = 'pour-status';
    meter.append(fill, status);
    bar.append(hold, meter);

    // Only the initiating pointer or key can release the hold.
    let owner: number | string | null = null;
    const begin = (id: number | string) => {
      if (owner !== null || engine.mode !== 'craft' || engine.craftStep !== 'color') return;
      owner = id;
      engine.beginCraftPour();
    };
    const stop = () => {
      if (owner !== null) engine.endCraftPour();
      owner = null;
    };
    hold.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      begin(e.pointerId);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture'] as const) {
      hold.addEventListener(type, e => { if (owner === e.pointerId) stop(); });
    }
    hold.addEventListener('keydown', e => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      if (!e.repeat) begin(e.key);
    });
    hold.addEventListener('keyup', e => { if (owner === e.key) stop(); });
    hold.addEventListener('blur', stop);
    window.addEventListener('blur', stop);
    engine.bus.on('craft:step_changed', ({ step }) => { if (step !== 'color') stop(); });
    engine.bus.on('cinema:changed', ({ enabled }) => { if (enabled) stop(); });

    const sync = (progress: number, active = false, completed = false) => {
      if (!active) owner = null;
      const percent = Math.round(progress * 100);
      fill.style.width = percent + '%';
      meter.setAttribute('aria-valuenow', String(percent));
      status.textContent = completed ? '✨ 灌胶脱模完成！ 100%' : active ? `灌胶中 ${percent}%...`
        : percent ? `已暂停 ${percent}%` : '0%';
      pressed(hold, active);
    };
    engine.bus.on('craft:pour_state', e => sync(e.progress, e.active, e.completed));
    engine.bus.on('mode:changed', () => sync(0));
    engine.bus.on('toy:changed', () => sync(0));
    sync(0);
  }

  private buildAddins() {
    const group = this.group('addins', 'addin-grid');
    for (const { id, name, colors } of ADDIN_CATALOG) {
      const chip = this.choice(group, name, () => this.engine.updateRecipe({ addin: id }),
        () => this.engine.recipe.addin === id);
      const sample = document.createElement('span');
      for (const color of colors) {
        const dot = document.createElement('i');
        dot.style.background = color;
        sample.append(dot);
      }
      if (!colors.length) sample.textContent = '○';
      chip.prepend(sample);
      this.fields.push(shopLock(chip, this.engine, 'addin', id, this.actions.onLocked));
    }
    const controls = this.group('addins', 'addin-controls');
    const slider = document.createElement('label');
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', min: '-0.5', max: '0.5', step: '0.01' });
    const output = document.createElement('output');
    slider.append('柔软度 ', input, output);
    input.oninput = () => this.engine.updateRecipe({ softnessBias: input.valueAsNumber });
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.hidden = true;
    file.onchange = () => {
      const photo = file.files?.[0];
      if (photo) void this.upload(photo);
      file.value = '';
    };
    const upload = button('上传照片', () => file.click());
    const clear = button('清除', () => {
      this.cancelUpload();
      this.engine.updateRecipe({ customImageDataUrl: null });
      this.actions.showToast('已清除照片贴图');
    });
    const note = document.createElement('small');
    this.fields.push(() => {
      input.valueAsNumber = this.engine.recipe.softnessBias;
      output.value = Math.round((input.valueAsNumber + .5) * 100) + '%';
      upload.disabled = this.engine.isSlimeFluidMode();
      clear.disabled = !this.engine.recipe.customImageDataUrl;
      note.textContent = upload.disabled ? '史莱姆不支持照片贴图' : '贴图仅供本次试捏，展示架只保留缩略图和配方';
    });
    controls.append(slider, file, upload, clear, note);
  }

  private cancelUpload() {
    this.requestId++;
    this.complete.disabled = false;
  }

  private async upload(photo: File) {
    if (photo.size > 10 * 1024 * 1024) {
      this.cancelUpload();
      this.actions.showToast('图片过大，请选择 10MB 以内的图片');
      return;
    }
    const request = ++this.requestId;
    this.complete.disabled = true;
    try {
      const customImageDataUrl = await photoDecal(photo);
      if (request !== this.requestId) return;
      this.engine.updateRecipe({ customImageDataUrl });
      this.actions.showToast('📸 照片已印上捏捏');
    } catch {
      if (request === this.requestId) this.actions.showToast('照片读取失败，请换一张图片');
    } finally {
      if (request === this.requestId) this.complete.disabled = false;
    }
  }

  private buildPackaging() {
    const group = this.group('package', 'package-grid');
    for (const [key, label] of [
      ['bagEnabled', 'Taba PVC 密封袋'], ['shellEnabled', '薄脆糖壳'], ['holdShape', '定型不回弹'],
    ] as const) {
      this.choice(group, label, () => {
        const enabled = !this.engine.recipe[key];
        this.engine.updateRecipe({ [key]: enabled });
        if (key === 'bagEnabled' && enabled) this.engine.setCraftBagSeal(0);
      }, () => this.engine.recipe[key]);
    }
    const flavors = shellPicker(this.engine, false);
    group.append(flavors.row);
    this.fields.push(flavors.sync);
    this.buildSealStrip(group);
    const preview = button('❄️ 急冻淋面预览', () => this.engine.triggerFreezeSpray(), 'freeze-preview');
    group.append(preview);
    this.fields.push(() => { preview.hidden = this.engine.isSlimeFluidMode(); });
    const label = document.createElement('label');
    label.textContent = '作品名称';
    this.name.maxLength = 24;
    label.append(this.name);
    group.append(label);
    this.fields.push(() => { this.name.placeholder = this.engine.getCurrentToy().name; });
  }

  private buildSealStrip(group: HTMLElement) {
    const strip = document.createElement('div');
    strip.className = 'seal-ritual';
    const label = document.createElement('span');
    label.textContent = '🔥 横划热封 Taba 袋口';
    const slider = document.createElement('input');
    Object.assign(slider, { type: 'range', min: '0', max: '1', step: '0.01' });
    slider.setAttribute('aria-label', label.textContent);
    slider.addEventListener('input', () => this.engine.setCraftBagSeal(slider.valueAsNumber));
    const status = document.createElement('output');
    strip.append(label, slider, status);
    group.append(strip);
    const sync = (progress: number, sealed: boolean) => {
      const percent = Math.round(progress * 100) + '%';
      slider.valueAsNumber = progress;
      slider.style.setProperty('--seal', percent);
      strip.classList.toggle('is-sealed', sealed);
      status.textContent = sealed ? '✓ 已热封锁鲜' : percent;
      slider.setAttribute('aria-valuetext', status.textContent);
    };
    this.engine.bus.on('craft:bag_seal', e => sync(e.progress, e.sealed));
    this.fields.push(() => {
      strip.hidden = !this.engine.recipe.bagEnabled;
      const progress = this.engine.workshop.bagSealProgress;
      sync(progress, progress >= .98);
    });
  }

  private move(offset: number) {
    const index = steps.findIndex(([id]) => id === this.engine.craftStep);
    const target = steps[index + offset];
    if (target) this.engine.setCraftStep(target[0]);
  }

  private syncRecipe = () => {
    if (this.engine.mode === 'craft') this.fields.forEach(update => update());
  };

  private syncMode = () => {
    this.root.hidden = this.engine.mode !== 'craft';
    if (this.root.hidden) {
      this.cancelUpload();
      this.name.value = '';
    } else {
      this.syncRecipe();
      this.syncStep();
    }
  };

  private syncStep = () => {
    const step = this.engine.craftStep;
    for (const [id, tab] of this.tabs) pressed(tab, id === step);
    for (const group of this.body.querySelectorAll<HTMLElement>('[data-step]')) {
      group.hidden = group.dataset.step !== step;
    }
    this.body.scrollTop = 0;
    this.prev.disabled = step === 'mold';
    this.next.hidden = step === 'package';
    this.tryNow.hidden = this.complete.hidden = !this.next.hidden;
  };
}
