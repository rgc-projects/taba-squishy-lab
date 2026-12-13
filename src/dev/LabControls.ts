import type { AsmrAudioEngine } from '../render/audio/AsmrAudioEngine';
import { button } from '../ui/controls';

// The graph is lazy and private. Inspect the live bank without loading samples
// or adding a debug accessor to the production engine.
export function audioBank(audio: AsmrAudioEngine) {
  return audio['graph']?.bank;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export function row(...items: HTMLElement[]) {
  const group = el('div', 'lab-row');
  group.append(...items);
  return group;
}

export function slider(name: string, title: string, min: number, max: number, step: number,
  read: () => number, write: (value: number) => void, format = (value: number) => value.toFixed(2)) {
  const label = el('label', 'lab-slider', title);
  const input = el('input');
  const display = el('span');
  Object.assign(input, { name, type: 'range', min: String(min), max: String(max), step: String(step) });
  input.setAttribute('aria-label', title);
  function sync() {
    const value = read();
    input.value = String(value);
    display.textContent = format(value);
    input.setAttribute('aria-valuetext', display.textContent);
  }
  input.addEventListener('input', () => { write(Number(input.value)); sync(); });
  label.append(input, display);
  sync();
  return { label, sync };
}

export function dropdown<T extends string>(title: string, choices: readonly { name: string; id: T }[],
  read: () => T, change: (value: T) => void) {
  const label = el('label', 'lab-select', title);
  const select = el('select');
  for (const item of choices) select.add(new Option(item.name, item.id));
  const sync = () => { select.value = read(); };
  select.addEventListener('change', () => { change(select.value as T); sync(); });
  label.append(select);
  sync();
  return { label, sync };
}

export function copyButton(title: string, read: () => string, status: HTMLElement) {
  return button(title, async () => {
    try {
      await navigator.clipboard.writeText(read());
      status.textContent = '已复制到剪贴板';
    } catch {
      status.textContent = '复制失败，请检查剪贴板权限';
    }
  });
}
