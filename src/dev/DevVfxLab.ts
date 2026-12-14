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
  const { audio, engine, renderer } = ctx;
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
  const timing = el('span'), uploads = el('span'), context = el('span');
  context.title = 'Audio state / recoveries';
  metrics.append(fps, timing, uploads, fingers, strain, shell, mix, context, peak);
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
  let meteredBank: ReturnType<typeof audioBank>;
  let frame = 0, start = 0, windowPeak = -Infinity;
  let lastFrames = 0, lastUploads = 0;
  function attach() {
    meter?.dispose();
    meter = audio.attachLevelMeter();
    meteredBank = audioBank(audio);
  }
  function report(ms: number) {
    const t = engine.telemetry;
    const diag = audio.getDiagnostics();
    const rate = (delta: number) => ms ? Math.round(1000 * delta / ms) : '–';
    fps.textContent = `FPS ${rate(renderer.framesRendered - lastFrames)}`;
    timing.textContent = `p95 ${renderer.p95FrameMs.toFixed(1)} ms`;
    uploads.textContent = `${rate(renderer.geometryUploads - lastUploads)} uploads/s`;
    lastFrames = renderer.framesRendered;
    lastUploads = renderer.geometryUploads;
    fingers.textContent = `fingers ${t.activeFingerCount}`;
    strain.textContent = `strain ${t.strainEnergy.toFixed(3)}`;
    shell.textContent = `shell ${Math.round(engine.shell.getShatteredRatio() * 100)}%`;
    mix.textContent = diag.mixProfile;
    context.textContent = `${diag.state} / ${diag.stalledRecoveries}`;
    peak.textContent = `peak ${Number.isFinite(windowPeak) ? windowPeak.toFixed(1) : '–'} dBFS`;
    windowPeak = -Infinity;
    if (views[active] === sandbox) sandbox.refreshTiers();
  }
  // Wall time, independent of pause and slow motion. Keep short peaks between reports.
  function sample(now: number) {
    if (meteredBank !== audioBank(audio)) attach();
    if (meter) windowPeak = Math.max(windowPeak, sound.measure(meter.sample()));
    if (now - start >= 250) {
      report(now - start);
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
    meteredBank = undefined;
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
    report(0);
    start = performance.now();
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
