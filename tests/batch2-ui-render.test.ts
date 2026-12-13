import * as T from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { SHELL_BY_ID } from '../src/core/data/toys';
import { CrispyGlazeLayer } from '../src/render/meshes/CrispyGlazeLayer';
import { IridescentBagMesh } from '../src/render/meshes/IridescentBagMesh';
import { MacroToolProp } from '../src/render/meshes/MacroToolProp';
import { createSculptedToy } from '../src/render/meshes/SculptedToyFactory';
import { VfxBurstSystem } from '../src/render/vfx/VfxBurstSystem';
import { CraftWorkshopDrawer } from '../src/ui/CraftWorkshopDrawer';
import { HudView } from '../src/ui/HudView';
import { SettingsModal } from '../src/ui/SettingsModal';
import { dt, play, point, tick } from './engine-fixture';
import { mockDom } from './mock-dom';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function studio() {
  const host = mockDom(), game = play();
  const settings = new SettingsModal(host, game, {
    onLocked: vi.fn(), onSaveNow: vi.fn(), onResetSave: vi.fn(), onImportSave: vi.fn(),
  });
  const hud = new HudView(host, game, {
    onToggleCraft: () => game.enterCraftMode(), onQuickSnapshot: vi.fn(), onOpenShowcase: vi.fn(), onOpenShare: vi.fn(),
    onOpenSettings: () => settings.open(), onOpenShop: vi.fn(), onLocked: vi.fn(), onUserGesture: vi.fn(),
  });
  const drawer = new CraftWorkshopDrawer(host, game, {
    onLocked: vi.fn(), onCompleteCraft: vi.fn(), showToast: vi.fn(),
  });
  hud.start();
  const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
  const buttons = (selector: string) => [...find(selector).querySelectorAll('button')];
  return { game, drawer, settings, find, buttons };
}

const toolIds = ['knead', 'pinch', 'stretch', 'spoon', 'stamp', 'orbit'];

it('switches all six tools, shows only valid stamp choices and flags cracked shells for freezing', () => {
  const { game, buttons, find } = studio();
  const tools = buttons('.tool-bar'), picker = find('.stamp-picker');
  expect(tools).toHaveLength(6);
  for (const [i, tool] of tools.entries()) {
    tool.click();
    expect(game.tool).toBe(toolIds[i]);
    expect(tool.getAttribute('aria-pressed')).toBe('true');
    expect(picker.hidden).toBe(game.tool !== 'stamp');
  }
  tools[4].click();
  const pills = buttons('.stamp-picker');
  expect(pills.map(b => b.textContent)).toEqual(['🐾 猫爪', '💗 爱心', '⭐ 星星']);
  for (const [i, pattern] of ['paw', 'heart', 'star'].entries()) {
    pills[i].click();
    expect(game.stampPattern).toBe(pattern);
    expect(pills.filter(b => b.getAttribute('aria-pressed') === 'true')).toEqual([pills[i]]);
  }
  const spray = vi.spyOn(game, 'triggerFreezeSpray');
  const freeze = find('.freeze-spray');
  expect(freeze.textContent).toBe('❄️ 急冻厚壳');
  expect(freeze.hidden).toBe(false);
  freeze.click();
  expect(spray).toHaveBeenCalledOnce();
  expect(find('.toast-host').textContent).toContain('❄️ 急冻凝结 · 全新脆皮已就绪');
  game.shell.shatterAll(point(), game.bus);
  expect(freeze.classList.contains('is-ready')).toBe(true);
  freeze.click();
  expect(freeze.classList.contains('is-ready')).toBe(false);
  game.selectToy('galaxy_slime');
  expect(picker.hidden && freeze.hidden).toBe(true);
});

it('cycles ambient audio, synchronizes the settings segments and accepts the full volume range', () => {
  const { game, find, buttons, settings } = studio();
  const toggle = find('.ambient-toggle');
  expect(toggle.textContent).toBe('☁️');
  expect(buttons('.hud-actions').at(-3)).toBe(toggle);
  for (const [id, icon, toast] of [
    ['rain', '🌧️', '窗外细雨'], ['cafe_hearth', '🔥', '温暖壁炉'], ['off', '☁️', '已关闭环境白噪音'],
  ]) {
    toggle.click();
    expect(game.settings.ambientPreset).toBe(id);
    expect(toggle.textContent).toBe(icon);
    expect(toggle.getAttribute('aria-pressed')).toBe(String(id !== 'off'));
    expect(toggle.getAttribute('aria-label')).toContain('环境白噪音');
    expect(find('.toast-host').textContent).toContain(toast);
  }
  settings.open();
  const segments = buttons('.ambient-presets');
  expect(segments).toHaveLength(3);
  segments[2].click();
  expect(game.settings.ambientPreset).toBe('cafe_hearth');
  expect(toggle.textContent).toBe('🔥');
  game.updateSettings({ ambientPreset: 'rain', ambientVolume: .53 });
  expect(segments.map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
  const input = [...find('.preferences').querySelectorAll('input')].find(i => i.name === 'ambientVolume')!;
  expect(input.valueAsNumber).toBe(.53);
  for (const level of [0, .7, 1]) {
    input.valueAsNumber = level;
    input.oninput!(new Event('input'));
    expect(game.settings.ambientVolume).toBe(level);
    expect(input.parentElement!.querySelector('output')!.value).toBe(level * 100 + '%');
  }
  const defaults = find('.preferences').querySelectorAll('option');
  expect([...defaults].map(o => o.value)).toEqual(toolIds);
});

it('fills on hold, pauses on release, and retains the completion message after release', () => {
  const { game, find, drawer } = studio();
  const pour = find('.pour-hold'), bar = find('.ritual-bar');
  game.enterCraftMode();
  expect(bar.hidden).toBe(true);
  drawer.root.querySelector('header')!.querySelectorAll('button')[1].click();
  expect(bar.hidden).toBe(false);
  const pointer = (type: string, pointerId = 7) =>
    pour.dispatchEvent(Object.assign(new Event(type), { pointerId, button: 0 }));
  const start = vi.spyOn(game, 'beginCraftPour'), stop = vi.spyOn(game, 'endCraftPour');
  pointer('pointerdown');
  expect(start).toHaveBeenCalledOnce();
  pointer('pointerup', 8);
  expect(game.workshop.pouring).toBe(true);
  game.step(.28);
  expect(find('.pour-fill').style.width).toBe('29%');
  expect(find('.pour-status').textContent).toContain('灌胶中 29%');
  pointer('pointerup');
  expect(stop).toHaveBeenCalledOnce();
  tick(game, 3);
  expect(game.workshop.pouring).toBe(false);
  expect(find('.pour-meter').getAttribute('aria-valuenow')).toBe('29');
  pointer('pointerdown');
  tick(game, 55);
  pointer('pointerup');
  expect(find('.pour-fill').style.width).toBe('100%');
  expect(find('.pour-status').textContent).toContain('✨ 灌胶脱模完成！');
  for (const type of ['pointerleave', 'pointercancel']) {
    pointer('pointerdown');
    pointer(type);
    expect(game.workshop.pouring).toBe(false);
  }
  pointer('pointerdown');
  game.setCraftStep('package');
  expect(game.workshop.pouring).toBe(false);
  game.exitCraftMode();
  expect(find('.pour-fill').style.width).toBe('0%');
});

it('restarts the seal on bag enable and follows the engine threshold and glaze preview', () => {
  const { game, buttons, find } = studio();
  game.enterCraftMode();
  game.setCraftStep('package');
  const bag = buttons('.package-grid')[0], strip = find('.seal-ritual');
  const slider = strip.querySelector('input')!;
  expect(slider).toMatchObject({ type: 'range', min: '0', max: '1', step: '0.01' });
  const seal = vi.spyOn(game, 'setCraftBagSeal'), event = vi.fn();
  game.bus.on('craft:bag_seal', event);
  bag.click();
  expect(strip.hidden).toBe(true);
  bag.click();
  expect(strip.hidden).toBe(false);
  expect(slider.valueAsNumber).toBe(0);
  for (const progress of [.45, .97, .98, 1]) {
    slider.valueAsNumber = progress;
    slider.dispatchEvent(new Event('input'));
    expect(seal).toHaveBeenLastCalledWith(progress);
    expect(event).toHaveBeenLastCalledWith({ progress, sealed: progress >= .98 });
    expect(strip.textContent!.includes('✓ 已热封锁鲜')).toBe(progress >= .98);
  }
  const freeze = vi.spyOn(game, 'triggerFreezeSpray');
  find('.freeze-preview').click();
  expect(freeze).toHaveBeenCalledOnce();
  game.selectToy('galaxy_slime');
  expect(find('.freeze-preview').hidden).toBe(true);
});

it('supports a keyboard pour and releases a held gesture on loss of focus', () => {
  const { game, find } = studio();
  game.enterCraftMode();
  game.setCraftStep('color');
  const hold = find('.pour-hold');
  const key = (type: string, repeat = false) =>
    hold.dispatchEvent(Object.assign(new Event(type), { key: ' ', repeat }));
  const start = vi.spyOn(game, 'beginCraftPour');
  key('keydown');
  key('keydown', true);
  expect(start).toHaveBeenCalledOnce();
  expect(hold.getAttribute('aria-pressed')).toBe('true');
  key('keyup');
  expect(hold.getAttribute('aria-pressed')).toBe('false');
  key('keydown');
  window.dispatchEvent(new Event('blur'));
  expect(game.workshop.pouring).toBe(false);
});

function uniforms(mesh: T.Mesh) {
  const shader = { ...T.ShaderLib.physical, uniforms: {} as Record<string, T.IUniform> };
  (mesh.material as T.MeshPhysicalMaterial).onBeforeCompile(
    shader as T.WebGLProgramParametersWithUniforms, {} as T.WebGLRenderer);
  return shader.uniforms;
}

function trackDisposal(object: T.Object3D) {
  const scene = new T.Scene();
  scene.add(object);
  const resources = new Set<T.Material | T.BufferGeometry>();
  object.traverse(child => {
    if (child instanceof T.Mesh) resources.add(child.geometry).add(child.material);
  });
  const disposals = [...resources].map(resource => vi.spyOn(resource, 'dispose'));
  return () => {
    expect(scene.children).toHaveLength(0);
    expect(disposals.length).toBeGreaterThan(0);
    for (const dispose of disposals) expect(dispose).toHaveBeenCalledOnce();
  };
}

it('orients both props to the surface, eases into contact and disposes shared meshes once', () => {
  const prop = new MacroToolProp(), { group } = prop;
  const checkDisposed = trackDisposal(group);
  const pos = new T.Vector3(.25, 1, -.42), normal = new T.Vector3(0, .8, .6);
  const pose = { pos, normal, active: true, pressing: false, pressure: 0 };
  expect(group.visible).toBe(false);
  prop.update('spoon', pose, dt);
  expect(group.getObjectByName('spoon')!.visible).toBe(true);
  expect(group.getObjectByName('stamp')!.visible).toBe(false);
  expect(group.position.distanceTo(pos.clone().addScaledVector(normal, .34))).toBeCloseTo(0);
  expect(new T.Vector3(0, 1, 0).applyQuaternion(group.quaternion).dot(normal)).toBeCloseTo(1);
  group.traverse(child => {
    if (!(child instanceof T.Mesh)) return;
    expect(child.material).toBeInstanceOf(T.MeshPhysicalMaterial);
    expect(child.renderOrder).toBe(12);
  });
  const pressed = { ...pose, pressing: true, pressure: .9 };
  prop.update('stamp', pressed, dt);
  expect(group.getObjectByName('spoon')!.visible).toBe(false);
  expect(group.getObjectByName('stamp')!.visible).toBe(true);
  expect(group.position.distanceTo(pos)).toBeGreaterThan(.04);
  expect(group.position.distanceTo(pos)).toBeLessThan(.34);
  prop.update('stamp', pressed, .3);
  expect(group.position.distanceTo(pos)).toBeLessThan(.04);
  const cap = group.getObjectByName('cap') as T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>;
  for (const [pattern, color] of [['paw', 'ffb3c1'], ['heart', 'ff8fab'], ['star', 'ffd166']] as const) {
    prop.setPattern(pattern);
    expect(cap.material.color.getHexString()).toBe(color);
  }
  prop.update('stamp', null, dt);
  expect(group.visible).toBe(false);
  prop.update('spoon', pose, dt);
  prop.update('orbit', pose, dt);
  expect(group.visible).toBe(false);
  prop.dispose();
  checkDisposed();
});

it('animates the coating over the full mold height and resets frost on a normal drizzle', () => {
  const game = play('custard_pudding'), toy = game.getCurrentToy();
  const data = createSculptedToy(toy);
  game.bindSculptMesh(data.restPositions, data.indices);
  game.triggerFreezeSpray();
  const glaze = new CrispyGlazeLayer(data, game.shell, toy.bounds.y + .03, SHELL_BY_ID[game.recipe.shellStyle]);
  const checkDisposed = trackDisposal(glaze.group);
  const { uCoatProgress, uCoatHeight, uFrostRim } = uniforms(glaze.group.children[0] as T.Mesh);
  expect(uCoatProgress.value).toBe(1);
  expect(uCoatHeight.value).toBeCloseTo(game.sculpt.computeBounds().maxY);
  glaze.startCoatAnimation(true);
  expect([uCoatProgress.value, uFrostRim.value]).toEqual([0, 1]);
  glaze.update(game.sculpt, .36);
  expect(uCoatProgress.value).toBeCloseTo(.875);
  glaze.update(game.sculpt, .36);
  expect(uCoatProgress.value).toBe(1);
  glaze.startCoatAnimation(false);
  expect([uCoatProgress.value, uFrostRim.value]).toEqual([0, 0]);
  glaze.dispose();
  checkDisposed();
  data.geometry.dispose();
});

it('holds the heat bar while swiping, fades after sealing and resets on a fresh bag', () => {
  const bag = new IridescentBagMesh(), { sculpt } = play();
  const checkDisposed = trackDisposal(bag.mesh);
  const { uSealSweep, uSealGlow } = uniforms(bag.mesh);
  const draw = (t: number) => bag.update(sculpt, sculpt.computeBounds(), [], 0, t);
  expect([uSealSweep.value, uSealGlow.value]).toEqual([1, 0]);
  bag.setSealSweep(.43, false);
  draw(.1);
  expect([uSealSweep.value, uSealGlow.value]).toEqual([.43, 1]);
  bag.setSealSweep(.98, true);
  draw(.2);
  expect(uSealGlow.value).toBeLessThan(1);
  expect(uSealGlow.value).toBeGreaterThan(0);
  for (let i = 3; i < 17; i++) draw(i * .1);
  expect(uSealGlow.value).toBe(0);
  bag.setSealSweep(.4, false);
  bag.reset();
  expect([uSealSweep.value, uSealGlow.value]).toEqual([1, 0]);
  bag.dispose();
  checkDisposed();
});

it('spirals frost inward and upward, glints on hard spoon hits and shimmers only on completion', () => {
  const game = play(), scene = new T.Scene(), fx = new VfxBurstSystem(scene, game);
  const particles = fx.bursts.group.children.find(o =>
    o instanceof T.InstancedMesh && o.material instanceof T.ShaderMaterial) as T.InstancedMesh;
  const position = () => new T.Vector3().setFromMatrixPosition(new T.Matrix4().fromArray(particles.instanceMatrix.array));
  const advance = (time = 0) => { fx.update(0, time); return particles.count; };
  game.triggerFreezeSpray();
  expect(advance()).toBeGreaterThan(40);
  const a = position();
  advance(.1);
  const b = position();
  expect(b.y).toBeGreaterThan(a.y);
  expect(Math.hypot(b.x, b.z)).toBeLessThan(Math.hypot(a.x, a.z));
  expect(b.z).not.toBeCloseTo(a.z);
  expect(advance(2)).toBe(0);
  const hit = (onShell: boolean, intensity: number) => game.bus.emit('tool:spoon_hit',
    { pos: point(.4), onShell, intensity, onSlime: false, audioProfile: 'silicone' });
  hit(false, .2);
  expect(advance()).toBe(0);
  hit(true, .2);
  const glints = advance();
  expect(glints).toBeGreaterThan(0);
  expect(position().x).toBeCloseTo(.4);
  hit(false, .9);
  expect(advance()).toBe(glints * 2);
  advance(1);
  game.beginCraftPour();
  expect(advance()).toBe(0);
  tick(game, 70);
  expect(advance()).toBeGreaterThan(glints);
  fx.dispose();
  expect(scene.children).toHaveLength(0);
});
