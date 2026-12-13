import type { GameEngine } from '../core/GameEngine';
import type { AsmrAudioEngine } from '../render/audio/AsmrAudioEngine';
import type { LevelMeter } from '../render/audio/MasterChain';
import type { SquishyRenderer } from '../render/SquishyRenderer';
import { button } from '../ui/controls';
import { buildAudioTab } from './AudioLabTab';
import { audioBank, el } from './LabControls';
import { buildPhysicsTab, buildSandboxTab } from './PhysicsSandboxTab';
import { buildShellTab } from './ShellLabTab';
import './lab.css';

export interface LabContext {
  engine: GameEngine;
  renderer: SquishyRenderer;
  audio: AsmrAudioEngine;
  clock: { scale: number; step: number };
  openShare?: () => void;
}

export function mountDevVfxLab(ctx: LabContext) {
  const { audio, engine } = ctx;
  const chip = button('🧪 F9 Lab', toggle, 'lab-chip');
  const panel = el('aside', 'lab-panel');
  panel.id = 'studio-lab';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Studio Lab');
  chip.setAttribute('aria-controls', panel.id);
  chip.setAttribute('aria-expanded', 'false');

  const header = el('header');
  const title = el('div', 'lab-title', 'STUDIO LAB');
  const close = button('✕', () => { hide(); chip.focus(); }, 'lab-close');
  close.setAttribute('aria-label', '关闭实验室');
  title.append(el('small', '', 'DEV'), close);
  const metrics = el('div', 'lab-metrics');
  const [fps, fingers, strain, shell, mix, peak] = Array.from({ length: 6 }, () => el('span'));
  metrics.append(fps, fingers, strain, shell, mix, peak);
  const nav = el('div', 'lab-tabs');
  nav.setAttribute('role', 'tablist');
  header.append(title, metrics, nav);
  panel.append(header);

  const sound = buildAudioTab(ctx);
  const fracture = buildShellTab(ctx);
  const physics = buildPhysicsTab(ctx);
  const sandbox = buildSandboxTab(ctx);
  const views = [sound, fracture, physics, sandbox];
  let active = 0;
  const tabs = ['🎧 试音台', '🍫 糖壳', '🫧 物理', '⚡ 沙盒'].map((label, index) => {
    const tab = button(label, () => select(index), 'lab-tab');
    const { root } = views[index];
    tab.id = `lab-tab-${index}`;
    root.id = `lab-view-${index}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', root.id);
    root.setAttribute('role', 'tabpanel');
    root.setAttribute('aria-labelledby', tab.id);
    nav.append(tab);
    panel.append(root);
    return tab;
  });
  const sync = () => views[active].sync();
  function select(index: number) {
    if (views[active] === fracture && index !== active) fracture.stopBurst();
    active = index;
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === active));
      tab.tabIndex = i === active ? 0 : -1;
      views[i].root.hidden = i !== active;
    });
    sync();
  }
  select(0);
  nav.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    select((active + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length);
    tabs[active].focus();
  });

  let meter: LevelMeter | null = null;
  let awaitingGraph = false;
  let frame = 0, frames = 0, start = 0, windowPeak = -Infinity;
  function attach() {
    meter = audio.attachLevelMeter();
    awaitingGraph = !meter && !audioBank(audio);
  }
  function report(rate: string) {
    const t = engine.telemetry;
    fps.textContent = `FPS ${rate}`;
    fingers.textContent = `fingers ${t.activeFingerCount}`;
    strain.textContent = `strain ${t.strainEnergy.toFixed(3)}`;
    shell.textContent = `shell ${Math.round(engine.shell.getShatteredRatio() * 100)}%`;
    mix.textContent = audio.audioProfileMode;
    peak.textContent = `peak ${Number.isFinite(windowPeak) ? windowPeak.toFixed(1) : '–'} dBFS`;
    windowPeak = -Infinity;
    if (views[active] === sandbox) sandbox.refreshTiers();
  }
  // Wall time, independent of pause and slow motion. Keep short peaks between reports.
  function sample(now: number) {
    if (awaitingGraph && audioBank(audio)) attach();
    if (meter) windowPeak = Math.max(windowPeak, sound.measure(meter.sample()));
    frames++;
    if (now - start >= 250) {
      report(String(Math.round(1000 * frames / (now - start))));
      frames = 0;
      start = now;
    }
    frame = requestAnimationFrame(sample);
  }

  const off: (() => void)[] = [];
  function hide() {
    panel.hidden = true;
    chip.setAttribute('aria-expanded', 'false');
    cancelAnimationFrame(frame);
    meter?.dispose();
    meter = null;
    fracture.stopBurst();
    for (const unsubscribe of off.splice(0)) unsubscribe();
  }
  function toggle() {
    if (!panel.hidden) return hide();
    if (document.documentElement.dataset.zen === 'on') return;
    panel.hidden = false;
    chip.setAttribute('aria-expanded', 'true');
    off.push(engine.bus.on('diy:updated', sync), engine.bus.on('settings:changed', sync),
      engine.bus.on('shell:reset', fracture.stopBurst), engine.bus.on('toy:changed', fracture.stopBurst));
    sync();
    attach();
    sound.resetMeter();
    windowPeak = -Infinity;
    report('–');
    start = performance.now();
    frames = 0;
    frame = requestAnimationFrame(sample);
  }
  engine.bus.on('cinema:changed', ({ enabled }) => { if (enabled && !panel.hidden) hide(); });
  window.addEventListener('keydown', event => {
    if (event.key !== 'F9' || event.repeat) return;
    event.preventDefault();
    toggle();
  });
  document.body.append(chip, panel);
}
