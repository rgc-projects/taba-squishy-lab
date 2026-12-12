import type { GameEngine } from '../core/GameEngine';
import { Mesh, MeshPhysicalMaterial } from 'three';
import { MATERIAL_FINISHES, SHELL_STYLES, TOY_CATALOG } from '../core/data/toys';
import { VISUAL_PROFILE_LIST } from '../render/profiles/VisualProfileRegistry';
import type { SquishyRenderer } from '../render/SquishyRenderer';
import { button, pressed } from '../ui/controls';

interface Context {
  engine: GameEngine;
  renderer: SquishyRenderer;
  clock: { scale: number; step: number };
}

export function mountDevVfxLab({ engine, renderer, clock }: Context) {
  const panel = document.createElement('aside');
  const chip = button('🧪 F9 Lab', toggle, 'lab-chip');
  const style = document.createElement('style');
  style.textContent = `
    .lab-chip, .lab-panel {
      position: fixed; left: 6px; z-index: 42; color: #edf5ff; background: #1e1b33e8;
      border: 1px solid #99eeff70; font: 12px/1.4 monospace; backdrop-filter: blur(12px);
    }
    .lab-chip {
      bottom: max(2px, env(safe-area-inset-bottom)); font-size: 10px;
      min-height: 18px; padding: 1px 6px; color: #aefaff;
    }
    .lab-panel {
      bottom: calc(28px + env(safe-area-inset-bottom)); width: min(285px, 96vw);
      border-radius: 16px; padding: 12px; max-height: 72dvh; overflow: auto;
    }
    .lab-panel div { display: flex; flex-wrap: wrap; gap: 5px; margin: 8px 0; }
    .lab-panel label { display: flex; justify-content: space-between; margin-top: 5px; align-items: center; }
    .lab-panel :is(button,select) {
      padding: 5px 8px; min-height: 28px; background: #38364e;
      color: #ddfcff; border-radius: 8px; font: inherit;
    }
    .lab-panel button[aria-pressed=true] { background: #a3f5ff; color: #17213b; }
    .lab-panel pre { color: #aefaff; margin: 6px 0; }
    [data-zen=on] :is(.lab-chip, .lab-panel) { display: none; }
  `;
  panel.className = 'lab-panel';
  panel.hidden = true;
  const metrics = document.createElement('pre');
  panel.append('VFX LAB  /  F9', metrics);
  const flags = { wireframe: false, stressHeatmap: false };
  function applyFlags() {
    renderer.scene.traverse(obj => {
      if (!(obj instanceof Mesh) || !(obj.material instanceof MeshPhysicalMaterial)) return;
      const uniforms = obj.material.userData.studio;
      if (!uniforms) return;
      obj.material.wireframe = flags.wireframe;
      uniforms.uStressHeatmap.value = Number(flags.stressHeatmap);
    });
  }
  engine.bus.on('toy:changed', applyFlags);
  function flag(key: keyof typeof flags, label: string) {
    const control = button(label, () => {
      flags[key] = !flags[key];
      applyFlags();
      pressed(control, flags[key]);
    });
    pressed(control, false);
    return control;
  }
  function row(...items: HTMLElement[]) {
    const group = document.createElement('div');
    group.append(...items);
    panel.append(group);
  }
  row(flag('wireframe', 'Wireframe'), flag('stressHeatmap', 'Stress Heatmap'));
  const pause = button('Pause', () => {
    engine.paused = !engine.paused;
    pressed(pause, engine.paused);
  });
  pressed(pause, engine.paused);
  row(pause, button('+1 Frame', () => {
    engine.paused = true;
    pressed(pause, true);
    engine.stepFixed();
    clock.step += engine.accumulator.fixedDt;
  }));
  const speeds: HTMLButtonElement[] = [];
  for (const speed of [1, .35, .15]) {
    const option = button(speed === 1 ? '1.0×' : speed + '×', () => {
      clock.scale = speed;
      speeds.forEach(item => pressed(item, item === option));
    });
    pressed(option, speed === clock.scale);
    speeds.push(option);
  }
  row(...speeds);
  row(button('+500 币', () => engine.progress.grantCoins(500)), button('解锁全部', () => {
    const locked = engine.economy.getCatalog().filter(item => !item.unlocked);
    engine.progress.grantCoins(locked.reduce((total, item) => total + item.cost, 0));
    for (const item of locked) engine.buyShopItem(item.category, item.id);
  }));
  row(
    button('Poke', () => engine.pokeCenter()),
    button('Pour FX', () => engine.bus.emit('craft:pour_fx', { paletteId: engine.recipe.paletteId })),
    button('Sprinkle FX', () => engine.bus.emit('craft:sprinkle_fx', {
      addin: engine.recipe.addin === 'none' ? 'sugar_sprinkles' : engine.recipe.addin,
    })),
    button('Recoat Shell', () => engine.recoatShell()),
    button('Reset', () => engine.resetShape()),
  );
  function switcher<T extends string>(name: string, choices: readonly { name: string; id: T }[],
    read: () => T, change: (value: T) => void) {
    const label = document.createElement('label');
    const select = document.createElement('select');
    for (const item of choices) select.add(new Option(item.name, item.id));
    select.onchange = () => change(select.value as T);
    label.append(name, select);
    panel.append(label);
    return () => { select.value = read(); };
  }
  const syncToy = switcher('Toy', TOY_CATALOG, () => engine.selectedToyId, id => engine.selectToy(id));
  const syncFinish = switcher('Finish', MATERIAL_FINISHES, () => engine.recipe.finish,
    finish => engine.updateRecipe({ finish }));
  const syncShell = switcher('Shell Style', SHELL_STYLES, () => engine.recipe.shellStyle,
    shellStyle => engine.updateRecipe({ shellEnabled: true, shellStyle }));
  const syncProfile = switcher('Profile', VISUAL_PROFILE_LIST, () => engine.settings.visualProfile,
    visualProfile => engine.updateSettings({ visualProfile }));
  engine.bus.on('diy:updated', () => { syncToy(); syncFinish(); syncShell(); });
  engine.bus.on('profile:changed', syncProfile);

  // Sample wall time independently of the simulation's time scale and pause state.
  let start = 0, frames = 0, frame = 0;
  function sample(now: number) {
    frames++;
    if (now - start >= 300) {
      const t = engine.telemetry;
      metrics.textContent = [
        `FPS ${Math.round(1000 * frames / (now - start))}   fingers ${t.activeFingerCount}`,
        `strain ${t.strainEnergy.toFixed(3)}   wobble ${t.wobbleEnergy.toFixed(3)}`,
        `compression ${t.peakCompression.toFixed(3)}`,
        `shell ${Math.round(t.shatteredRatio * 100)}%   bubbles ${t.remainingBubbles}`,
      ].join('\n');
      frames = 0;
      start = now;
    }
    frame = requestAnimationFrame(sample);
  }
  function toggle() {
    panel.hidden = !panel.hidden;
    chip.setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden) return cancelAnimationFrame(frame);
    syncToy();
    syncFinish();
    syncShell();
    syncProfile();
    start = performance.now();
    frames = 0;
    frame = requestAnimationFrame(sample);
  }
  window.addEventListener('keydown', event => {
    if (event.key !== 'F9' || event.repeat) return;
    event.preventDefault();
    toggle();
  });
  document.body.append(style, chip, panel);
}
