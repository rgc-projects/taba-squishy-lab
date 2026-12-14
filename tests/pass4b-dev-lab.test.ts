import { Mesh, MeshPhysicalMaterial, Scene } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { savedRecipe } from '../src/core/data/toys';
import { encodeRecipeCode } from '../src/core/RecipeCode';
import { DEFAULT_SHELL_TUNING } from '../src/core/systems/ShellSystem';
import { mountDevVfxLab, type LabContext } from '../src/dev/DevVfxLab';
import { setup } from './mock-audio';
import { mockDom } from './mock-dom';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function studio() {
  const { game: engine, audio, ctx } = setup();
  engine.sandboxMode = false;
  const { AudioContext } = window;
  const body = mockDom();
  Object.assign(window, { AudioContext });
  Object.assign(document, { body });
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const request = vi.fn((_frame: FrameRequestCallback) => 123);
  const cancel = vi.fn();
  vi.stubGlobal('requestAnimationFrame', request);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const tick = () => request.mock.calls.at(-1)![0](performance.now() + 300);
  const attach = vi.spyOn(audio, 'attachLevelMeter');
  const scene = new Scene(), clock = { scale: 1, step: 0 }, openShare = vi.fn();
  const renderer = { scene, framesRendered: 0, geometryUploads: 0, p95FrameMs: 17.2 };
  mountDevVfxLab({ engine, audio, clock, openShare, renderer: renderer as LabContext['renderer'] });
  const find = (selector: string) => body.querySelector<HTMLElement>(selector)!;
  const named = (name: string) => [...body.querySelectorAll('button')].find(b => b.textContent === name)!;
  const click = (name: string) => named(name).click();
  const input = (name: string) => [...body.querySelectorAll('input')].find(i => i.name === name)!;
  const slide = (name: string, value: number) => {
    input(name).value = String(value);
    input(name).dispatchEvent(new Event('input'));
  };
  return { engine, audio, ctx, attach, tick, request, cancel, scene, clock, openShare, writeText,
    find, named, click, input, slide, chip: find('.lab-chip'), panel: find('.lab-panel') };
}

it('opens one of four views via chip or F9, ignores repeats and detaches on close or Zen', () => {
  const { engine, attach, request, cancel, chip, panel, find } = studio();
  const dispose = vi.fn();
  attach.mockReturnValue({ sample: vi.fn(), dispose });
  const key = (repeat = false) => window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'F9', repeat }));
  expect(chip.textContent).toBe('🧪 F9 Lab');
  expect(panel.hidden).toBe(true);
  expect(attach).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  chip.click();
  expect(panel.hidden).toBe(false);
  const tabs = [...panel.querySelectorAll<HTMLButtonElement>('.lab-tab')];
  expect(tabs.map(tab => tab.textContent)).toEqual(['🎧 试音台', '🍫 糖壳', '🫧 物理', '⚡ 沙盒']);
  for (const tab of tabs) {
    tab.click();
    expect(tab.getAttribute('aria-selected')).toBe('true');
    const visible = [...panel.querySelectorAll<HTMLElement>('.lab-view')].filter(view => !view.hidden);
    expect(visible.map(view => view.id)).toEqual([tab.getAttribute('aria-controls')]);
  }
  key(true);
  expect(panel.hidden).toBe(false);
  expect(attach).toHaveBeenCalledOnce();
  key();
  expect(panel.hidden).toBe(true);
  expect(cancel).toHaveBeenCalledWith(123);
  expect(dispose).toHaveBeenCalledOnce();
  key();
  expect(panel.hidden).toBe(false);
  chip.click();
  expect(panel.hidden).toBe(true);
  key();
  find('.lab-close').click();
  expect(chip.getAttribute('aria-expanded')).toBe('false');
  key();
  document.documentElement.dataset.zen = 'on';
  engine.bus.emit('cinema:changed', { enabled: true });
  key();
  expect(panel.hidden).toBe(true);
  expect(dispose).toHaveBeenCalledTimes(4);
});

it('switches mixes, auditions the selected shell and current toy, and syncs white noise', () => {
  const { engine, audio, chip, click, find, named, slide } = studio();
  const mix = vi.spyOn(audio, 'setMixProfile');
  const audition = vi.spyOn(audio, 'audition').mockResolvedValue(true);
  chip.click();
  click('V3.1 经典立体声');
  expect(mix).toHaveBeenCalledWith('v31_classic');
  expect(named('V3.1 经典立体声').getAttribute('aria-pressed')).toBe('true');
  click('V3.2 HRTF 真双耳');
  expect(mix).toHaveBeenLastCalledWith('v32_binaural');
  click('轻敲 Tap');
  expect(audition).toHaveBeenCalledWith('shell:tap', { pan: 0, intensity: .85, shellKind: 'choco', toyProfile: 'silicone' });
  slide('pan', -.75);
  slide('intensity', .42);
  const family = find('.lab-audio').querySelector('select')!;
  family.value = 'icing';
  family.dispatchEvent(new Event('change'));
  engine.selectToy('cloud_bear');
  click('剥落+落渣 Shatter');
  expect(audition).toHaveBeenLastCalledWith('shell:shatter', { pan: -.75, intensity: .42, shellKind: 'icing', toyProfile: 'foam' });
  click('离手回弹');
  expect(audition).toHaveBeenLastCalledWith('squish:release_wobble', expect.objectContaining({ toyProfile: 'foam' }));
  expect(find('.lab-audio').querySelectorAll('.lab-pads').length).toBe(4);
  click('🌧️ 细雨');
  expect(engine.settings.ambientPreset).toBe('rain');
  engine.updateSettings({ ambientPreset: 'cafe_hearth' });
  expect(named('🔥 壁炉').getAttribute('aria-pressed')).toBe('true');
});

it('attaches after the first audition, distinguishes peak from RMS and holds a resettable warning', async () => {
  const { audio, ctx, chip, click, attach, tick, find } = studio();
  let amplitude = 1;
  const analyser = Object.assign(ctx.createGain(), {
    getFloatTimeDomainData(data: Float32Array) { data.fill(0); data.fill(amplitude, 0, 256); },
  });
  Object.assign(ctx, { createAnalyser: () => analyser });
  const play = vi.spyOn(audio, 'audition');
  chip.click();
  expect(attach).toHaveReturnedWith(null);
  click('轻敲 Tap');
  expect(await play.mock.results[0].value).toBe(true);
  tick();
  expect(find('.lab-levels').textContent).toContain('Peak0.0RMS-6.0');
  expect(find('.lab-max').textContent).toContain('削波');
  expect(find('.lab-metrics').textContent).toContain('peak 0.0 dBFS');
  expect(find('.lab-metrics').textContent).toContain('p95 17.2 ms');
  expect(find('.lab-metrics').textContent).toContain('0 uploads/s');
  expect(find('.lab-metrics').textContent).toContain('running / 0');
  amplitude = .6;
  tick();
  expect(find('.lab-track').querySelector('div')!.dataset.level).toBe('warm');
  expect(find('.lab-max').textContent).toContain('0.0 dBFS');
  click('清零峰值');
  amplitude = .25;
  tick();
  expect(find('.lab-max').textContent).toContain('-12.0 dBFS');
  click('⚡ 沙盒');
  expect(find('.lab-tiers').textContent).toContain('4/4');
  chip.click();
  expect(analyser.disconnect).toHaveBeenCalledOnce();
});

it('steps real plates, syncs constrained thresholds and copies or resets live tuning', async () => {
  const { engine, chip, click, slide, input, writeText, find } = studio();
  const shell = engine.shell;
  const step = vi.spyOn(shell, 'debugAdvancePlate');
  chip.click();
  click('🍫 糖壳');
  click('冰糖');
  expect(engine.recipe).toMatchObject({ shellEnabled: true, shellStyle: 'amber_tanghulu' });
  for (const name of ['① 轻敲 Tap', '② 裂纹 Crack', '③ 压塌 Buckle', '④ 翘边剥落 Shatter']) click(name);
  expect(step.mock.calls.map(([stage]) => stage)).toEqual(['tap', 'crack', 'buckle', 'shatter']);
  expect(shell.getShatteredCount()).toBe(1);
  click('重置整壳');
  expect(shell.getShatteredCount()).toBe(0);
  slide('crackThreshold', .58);
  expect(shell.tuning.crackThreshold).toBe(.58);
  slide('buckleThreshold', .5);
  expect(input('crackThreshold').value).toBe('0.49');
  slide('shatterCooldown', .155);
  expect(find('.lab-shell').textContent).toContain('155 ms');
  click('📋 复制调参 JSON');
  await Promise.resolve();
  expect(writeText).toHaveBeenCalledWith(JSON.stringify(shell.tuning, null, 2));
  expect(find('.lab-shell').textContent).toContain('已复制');
  click('恢复默认参数');
  expect(shell.tuning).toEqual(DEFAULT_SHELL_TUNING);
  for (const [name, value] of Object.entries(DEFAULT_SHELL_TUNING)) expect(Number(input(name).value)).toBe(value);
});

it('staggers four shatters by 140 ms and never advances a replacement or hidden shell', () => {
  vi.useFakeTimers();
  const { engine, chip, click } = studio();
  chip.click();
  click('🍫 糖壳');
  click('💥 连爆 4 块');
  for (let n = 1; n <= 4; n++) {
    vi.advanceTimersByTime(139);
    expect(engine.shell.getShatteredCount()).toBe(n);
    vi.advanceTimersByTime(1);
  }
  click('💥 连爆 4 块');
  click('莓巧');
  vi.advanceTimersByTime(500);
  expect(engine.shell.getShatteredCount()).toBe(0);
  click('💥 连爆 4 块');
  engine.selectToy('cloud_bear');
  vi.advanceTimersByTime(500);
  expect(engine.shell.enabled).toBe(false);
  click('💥 连爆 4 块');
  chip.click();
  vi.advanceTimersByTime(500);
  expect(engine.shell.getShatteredCount()).toBe(1);
});

it('keeps scene flags, fixed stepping, time scale and recipe dropdowns wired', () => {
  const { engine, chip, click, clock, scene, find } = studio();
  const material = new MeshPhysicalMaterial();
  material.userData.studio = { uStressHeatmap: { value: 0 } };
  scene.add(new Mesh(undefined, material));
  chip.click();
  click('🫧 物理');
  click('Wireframe');
  click('Stress Heatmap');
  expect(material.wireframe).toBe(true);
  expect(material.userData.studio.uStressHeatmap.value).toBe(1);
  click('0.35×');
  click('+1 Frame');
  expect(clock).toEqual({ scale: .35, step: engine.accumulator.fixedDt });
  expect(engine.paused).toBe(true);
  engine.selectToy('crystal_berry');
  const selects = find('.lab-physics').querySelectorAll('select');
  expect([...selects].map(s => s.value)).toEqual([engine.selectedToyId, engine.recipe.finish,
    engine.recipe.shellStyle, engine.settings.visualProfile]);
});

it('grants coins, buys every locked item, resets tutorial flags and shares the live recipe', () => {
  const { engine, chip, click, find, openShare, writeText } = studio();
  chip.click();
  click('⚡ 沙盒');
  const before = engine.progress.coins;
  click('+500 币');
  expect(engine.progress.coins).toBe(before + 500);
  expect(engine.economy.hasLockedItems).toBe(true);
  click('解锁全部');
  expect(engine.economy.getCatalog().every(item => item.unlocked)).toBe(true);
  expect(engine.progress.coins).toBe(before + 500);
  engine.markTutorialSeen('gestureHintSeen');
  engine.markTutorialSeen('shellHintSeen');
  const updated = vi.fn();
  engine.bus.on('tutorial:updated', updated);
  click('重置首玩引导');
  expect(updated).toHaveBeenCalledWith({ tutorial: { gestureHintSeen: false, shellHintSeen: false } });
  engine.selectToy('butter_toast');
  const code = encodeRecipeCode(savedRecipe(engine.recipe));
  expect(find('code').textContent).toBe(code);
  click('📋 复制当前 TABA 口令');
  expect(writeText).toHaveBeenCalledWith(code);
  click('💌 打开明信片');
  expect(openShare).toHaveBeenCalledOnce();
});
