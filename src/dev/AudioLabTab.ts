import type { ShellAudioKind } from '../core/types';
import type { AuditionCue } from '../render/audio/AsmrAudioEngine';
import type { LevelMeter } from '../render/audio/MasterChain';
import { ambientPresets, button, segmentedPicker } from '../ui/controls';
import type { LabContext } from './DevVfxLab';
import { audioBank, dropdown, el, row, slider } from './LabControls';

const groups: [string, [string, AuditionCue][]][] = [
  ['🍫 糖壳四段', [
    ['轻敲 Tap', 'shell:tap'], ['裂纹 Crack', 'shell:crack'],
    ['压塌 Buckle', 'shell:buckle'], ['剥落+落渣 Shatter', 'shell:shatter'],
  ]],
  ['🛍️ 密封袋 & 气珠', [
    ['袋子折响', 'bag:crinkle'], ['袋子热封', 'craft:bag_seal'], ['波波珠爆破', 'bubble:pop'],
  ]],
  ['🫧 材质手感', [
    ['触碰', 'squish:impulse'], ['揉捏底床', 'squish:strain'], ['离手回弹', 'squish:release_wobble'],
    ['silicone_peel', 'silicone_peel'], ['foam_exhale', 'foam_exhale'],
  ]],
  ['🥄 道具 & 工坊', [
    ['甜品勺敲击', 'tool:spoon_hit'], ['压印章', 'tool:stamp_press'], ['急冻喷雾', 'tool:freeze_spray'],
    ['淋面', 'craft:glaze_coat'], ['灌胶', 'craft:pour_fx'], ['撒料', 'craft:sprinkle_fx'], ['脱模完成', 'craft:completed'],
  ]],
];

function levelDisplay() {
  const root = el('div', 'lab-meter');
  const readout = el('div', 'lab-levels');
  const scale = el('div', 'lab-scale');
  scale.append(...['-60', '-45', '-30', '-15', '0'].map(tick => el('span', '', tick)));
  const max = el('span', 'lab-max');
  const bars = ['Peak', 'RMS'].map(name => {
    const track = el('div', 'lab-track');
    const fill = el('div');
    const value = el('span');
    track.append(fill);
    readout.append(name, track, value);
    return (db: number) => {
      const fraction = Math.max(0, Math.min(1, 1 + db / 60));
      fill.style.setProperty('transform', `scaleX(${fraction})`);
      fill.dataset.level = db > -1.5 ? 'hot' : db >= -6 ? 'warm' : 'safe';
      value.textContent = Number.isFinite(db) ? db.toFixed(1) : '–';
    };
  });
  let held = -Infinity;
  function draw(peak: number, rms: number) {
    bars[0](peak);
    bars[1](rms);
    const warning = held > -1.5;
    max.dataset.clip = String(warning);
    max.textContent = `${warning ? '⚠ 削波风险' : 'MAX'} ${Number.isFinite(held) ? held.toFixed(1) : '–'} dBFS`;
  }
  function resetMeter() {
    held = -Infinity;
    draw(held, held);
  }
  function measure({ peak, db }: ReturnType<LevelMeter['sample']>) {
    // MasterChain.db is RMS, whereas peak is a linear amplitude.
    const peakDb = 20 * Math.log10(Math.max(1e-6, peak));
    held = Math.max(held, peakDb);
    if (!root.parentElement?.hidden) draw(peakDb, db);
    return peakDb;
  }
  root.append(readout, scale, row(max, button('清零峰值', resetMeter)));
  return { root, measure, resetMeter };
}

export function buildAudioTab({ engine, audio }: LabContext) {
  const root = el('section', 'lab-view lab-audio');
  const profiles = segmentedPicker('混音模式', 'lab-row', [
    ['v31_classic', 'V3.1 经典立体声'], ['v32_binaural', 'V3.2 HRTF 真双耳'],
  ], () => audio.audioProfileMode, profile => { audio.setMixProfile(profile); profiles.sync(); });
  const meter = levelDisplay();
  let pan = 0, intensity = .85, shellKind: ShellAudioKind = 'choco';
  const balance = slider('pan', '声像 Pan', -1, 1, .01, () => pan, value => { pan = value; },
    value => `${value > 0 ? '+' : ''}${value.toFixed(2)} ${value < 0 ? '左耳' : value > 0 ? '右耳' : '中央'}`);
  const velocity = slider('intensity', '力度', .2, 1, .01, () => intensity, value => { intensity = value; });
  const family = dropdown<ShellAudioKind>('糖壳音色', [
    { id: 'choco', name: 'choco 醇黑巧' }, { id: 'sugar', name: 'sugar 冰糖' }, { id: 'icing', name: 'icing 糖霜' },
  ], () => shellKind, value => { shellKind = value; });
  root.append(profiles.row, meter.root, balance.label, velocity.label, family.label);

  const status = el('output', 'lab-status');
  let lastCue = 0;
  async function play(cue: AuditionCue) {
    const id = ++lastCue;
    const toyProfile = engine.getCurrentToy().audioProfile;
    status.textContent = cue;
    // audition prepares/resumes the graph in this gesture and loads only the required banks.
    const played = await audio.audition(cue, { pan, intensity, shellKind, toyProfile });
    if (!played && id === lastCue) status.textContent = '未播放，请检查音量或音频资源';
  }
  root.append(status);
  for (const [title, cues] of groups) {
    const buttons = cues.map(([label, cue]) => {
      const pad = button(label, () => void play(cue));
      pad.title = cue;
      return pad;
    });
    const pads = row(...buttons);
    pads.classList.add('lab-pads');
    if (buttons.length === 4) pads.classList.add('lab-pairs');
    root.append(el('h3', '', title), pads);
  }
  const ambient = segmentedPicker('白噪音', 'lab-row', ambientPresets,
    () => engine.settings.ambientPreset, ambientPreset => {
      if (ambientPreset !== 'off' && !audioBank(audio)) void audio.unlock();
      engine.updateSettings({ ambientPreset });
    });
  root.append(el('h3', '', '🌧️ 白噪音快捷'), ambient.row);
  function sync() {
    profiles.sync();
    ambient.sync();
  }
  return { root, sync, measure: meter.measure, resetMeter: meter.resetMeter };
}
