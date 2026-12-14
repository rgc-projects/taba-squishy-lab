import { Mesh, MeshPhysicalMaterial } from 'three';
import { MATERIAL_FINISHES, savedRecipe, SHELL_STYLES, TOY_CATALOG } from '../core/data/toys';
import { encodeRecipeCode } from '../core/RecipeCode';
import { initialBanks, shellBanks, WORKSHOP } from '../render/audio/AudioTiers';
import type { Bank } from '../render/audio/MaterialProfiles';
import { VISUAL_PROFILE_LIST } from '../render/profiles/VisualProfileRegistry';
import { button, pressed } from '../ui/controls';
import type { LabContext } from './DevVfxLab';
import { audioBank, copyButton, dropdown, el, row } from './LabControls';

export function buildPhysicsTab({ engine, renderer, clock }: LabContext) {
  const root = el('section', 'lab-view lab-physics');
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
  engine.bus.on('toy:changed', () => { if (flags.wireframe || flags.stressHeatmap) applyFlags(); });
  function flag(key: keyof typeof flags, label: string) {
    const control = button(label, () => {
      flags[key] = !flags[key];
      applyFlags();
      pressed(control, flags[key]);
    });
    pressed(control, false);
    return control;
  }
  const pause = button('Pause', () => {
    engine.paused = !engine.paused;
    pressed(pause, engine.paused);
  });
  const step = button('+1 Frame', () => {
    engine.paused = true;
    pressed(pause, true);
    engine.stepFixed();
    clock.step += engine.accumulator.fixedDt;
  });
  const speeds = [1, .35, .15].map(speed => {
    const control = button(`${speed === 1 ? '1.0' : speed}×`, () => { clock.scale = speed; syncSpeed(); });
    return { speed, control };
  });
  function syncSpeed() {
    speeds.forEach(({ speed, control }) => pressed(control, speed === clock.scale));
  }
  const selectors = [
    dropdown('Toy', TOY_CATALOG, () => engine.selectedToyId, id => engine.selectToy(id)),
    dropdown('Finish', MATERIAL_FINISHES, () => engine.recipe.finish, finish => engine.updateRecipe({ finish })),
    dropdown('Shell Style', SHELL_STYLES, () => engine.recipe.shellStyle,
      shellStyle => engine.updateRecipe({ shellEnabled: true, shellStyle })),
    dropdown('Visual Profile', VISUAL_PROFILE_LIST, () => engine.settings.visualProfile,
      visualProfile => engine.updateSettings({ visualProfile })),
  ];
  root.append(el('h3', '', '视图'), row(flag('wireframe', 'Wireframe'), flag('stressHeatmap', 'Stress Heatmap')),
    el('h3', '', '模拟时钟'), row(pause, step), row(...speeds.map(s => s.control)),
    el('h3', '', '快速触发'), row(
      button('Poke', () => engine.pokeCenter()),
      button('Pour FX', () => engine.bus.emit('craft:pour_fx', { paletteId: engine.recipe.paletteId })),
      button('Sprinkle FX', () => engine.bus.emit('craft:sprinkle_fx', {
        addin: engine.recipe.addin === 'none' ? 'sugar_sprinkles' : engine.recipe.addin,
      })),
      button('Reset', () => engine.resetShape()),
    ), el('h3', '', '场景'), ...selectors.map(s => s.label));
  function sync() {
    pressed(pause, engine.paused);
    syncSpeed();
    selectors.forEach(s => s.sync());
  }
  return { root, sync };
}

export function buildSandboxTab({ engine, audio, openShare }: LabContext) {
  const root = el('section', 'lab-view lab-sandbox');
  const status = el('output', 'lab-status');
  const code = el('code');
  const recipeCode = () => encodeRecipeCode(savedRecipe(engine.recipe));
  const grant = button('+500 币', () => {
    engine.progress.grantCoins(500);
    status.textContent = `余额 ${engine.progress.coins} 币`;
  });
  const unlock = button('解锁全部', () => {
    const locked = engine.economy.getCatalog().filter(item => !item.unlocked);
    engine.progress.grantCoins(locked.reduce((total, item) => total + item.cost, 0));
    for (const item of locked) engine.buyShopItem(item.category, item.id);
    status.textContent = `已解锁 ${locked.length} 项`;
  });
  const tutorial = button('重置首玩引导', () => {
    engine.tutorial = { shellHintSeen: false, gestureHintSeen: false };
    engine.bus.emit('tutorial:updated', { tutorial: { ...engine.tutorial } });
    status.textContent = '首玩引导已重置';
  });
  const share = button('💌 打开明信片', () => openShare?.());
  share.disabled = !openShare;
  const tiers = el('div', 'lab-tiers');
  const context = el('span'), loaded = el('span');
  tiers.append(el('span', '', 'Audio state / recoveries'), context, el('span', '', '已加载音频库'), loaded);
  function tier(name: string) {
    const label = el('span');
    const count = el('span');
    tiers.append(label, count);
    return (banks: readonly Bank[], detail = '') => {
      const bank = audioBank(audio);
      const ready = banks.filter(id => bank?.isReady(id)).length;
      const title = detail ? `${name} · ${detail}` : name;
      const value = `${ready}/${banks.length}`;
      if (label.textContent !== title) label.textContent = title;
      if (count.textContent !== value) {
        count.textContent = value;
        count.dataset.ready = String(ready === banks.length);
      }
    };
  }
  const toy = tier('材质'), shell = tier('糖壳'), workshop = tier('工坊');
  function refreshTiers() {
    const { state, stalledRecoveries, loadedBanks } = audio.getDiagnostics();
    context.textContent = `${state} / ${stalledRecoveries}`;
    loaded.textContent = String(loadedBanks);
    const audioProfile = engine.getCurrentToy().audioProfile;
    const kind = engine.shell.audioKind;
    toy(initialBanks({ audioProfile, bagEnabled: engine.recipe.bagEnabled }), audioProfile);
    shell(shellBanks(kind), kind);
    workshop(WORKSHOP);
  }
  root.append(el('h3', '', '存档与进度'), row(grant, unlock, tutorial),
    el('h3', '', '当前配方'), code, row(share, copyButton('📋 复制当前 TABA 口令', recipeCode, status)), status,
    el('h3', '', '音频分层 · 已就绪 / 总数'), tiers);
  function sync() {
    code.textContent = recipeCode();
    status.textContent = '';
    refreshTiers();
  }
  return { root, sync, refreshTiers };
}
