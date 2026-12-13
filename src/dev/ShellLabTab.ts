import type { ShellTuning } from '../core/types';
import { button, shellPicker } from '../ui/controls';
import type { LabContext } from './DevVfxLab';
import { copyButton, el, row, slider } from './LabControls';

const stages = [
  ['tap', '① 轻敲 Tap'], ['crack', '② 裂纹 Crack'],
  ['buckle', '③ 压塌 Buckle'], ['shatter', '④ 翘边剥落 Shatter'],
] as const;

const tuning: [keyof ShellTuning, string, number, number, number, ((n: number) => string)?][] = [
  ['crackThreshold', '裂纹阈值', .15, .60, .01],
  ['buckleThreshold', '压塌阈值', .45, .92, .01],
  ['shatterThreshold', '剥落阈值', .75, 1.40, .01],
  ['shatterCooldown', '错峰冷却', .04, .28, .001, n => `${Math.round(n * 1000)} ms`],
  ['sinkDepth', '压塌下沉', .010, .060, .001, n => n.toFixed(3)],
  ['crackWidth', '裂纹宽度', .5, 2, .01],
  ['shardBounce', '碎屑弹跳', 0, .65, .01],
];

export function buildShellTab({ engine }: LabContext) {
  const { shell, bus } = engine;
  const root = el('section', 'lab-view lab-shell');
  const flavors = shellPicker(engine, true);
  flavors.row.className = 'shell-flavor-grid';
  const status = el('output', 'lab-status');
  const freeze = button('❄️ 急冻凝结', () => engine.triggerFreezeSpray());
  let timer: number | undefined;
  function stopBurst() {
    window.clearTimeout(timer);
    timer = undefined;
  }
  function advance(stage: typeof stages[number][0], count = 1) {
    stopBurst();
    if (!shell.enabled) engine.recoatShell();
    shell.debugAdvancePlate(stage, bus);
    if (count > 1) timer = window.setTimeout(() => advance(stage, count - 1), 140);
  }
  const steps = row(...stages.map(([stage, label]) => button(label, () => advance(stage))));
  steps.classList.add('lab-steps');
  root.append(el('h3', '', '糖壳口味'), flavors.row, el('h3', '', '单步破壳'), steps,
    row(button('重置整壳', () => engine.recoatShell()), button('💥 连爆 4 块', () => advance('shatter', 4)), freeze),
    el('h3', '', '实时调参'));

  const controls = tuning.map(([key, label, min, max, step, format]) =>
    slider(key, label, min, max, step, () => shell.tuning[key], value => {
      shell.setTuning({ [key]: value });
      // Threshold ordering can also move the preceding sliders.
      syncTuning();
    }, format));
  function syncTuning() {
    for (const control of controls) control.sync();
    status.textContent = '';
  }
  const reset = button('恢复默认参数', () => { shell.resetTuning(); syncTuning(); });
  const copy = copyButton('📋 复制调参 JSON', () => JSON.stringify(shell.tuning, null, 2), status);
  root.append(...controls.map(control => control.label), row(reset, copy), status);
  function sync() {
    flavors.sync();
    // Unlike the HUD, the lab can enable a shell directly from any flavor.
    flavors.row.hidden = false;
    freeze.disabled = engine.isSlimeFluidMode();
    syncTuning();
  }
  return { root, sync, stopBurst };
}
