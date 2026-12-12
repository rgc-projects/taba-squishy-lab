import { SHELL_STYLES } from '../core/data/toys';
import type { GameEngine } from '../core/GameEngine';
import type { ToyDefinition } from '../core/types';

export const tools = [
  ['knead', '👆 揉捏'], ['pinch', '🤏 双指捏'], ['stretch', '🧲 拉扯'], ['orbit', '🔄 环视'],
] as const;

export function button(label: string, action: () => void, className = '') {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = label;
  element.onclick = action;
  return element;
}

export function pressed(element: HTMLElement, active: boolean) {
  const value = String(active);
  if (element.getAttribute('aria-pressed') !== value) element.setAttribute('aria-pressed', value);
}

export function shellPicker(engine: GameEngine, compact: boolean) {
  const row = document.createElement('div');
  row.className = compact ? 'shell-flavor-row glass' : 'shell-flavor-grid';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', '脆皮口味');
  const choices = SHELL_STYLES.map(({ id, name, shortName, color, rimColor }) => {
    const chip = button(compact ? shortName : name,
      () => engine.updateRecipe({ shellEnabled: true, shellStyle: id }), 'shell-flavor');
    chip.title = name;
    chip.style.setProperty('--shell', color);
    chip.style.setProperty('--rim', rimColor);
    row.append(chip);
    return { id, chip };
  });
  function sync() {
    const { shellEnabled, shellStyle } = engine.recipe;
    row.hidden = compact && (!shellEnabled || engine.isSlimeFluidMode());
    for (const { id, chip } of choices) pressed(chip, shellEnabled && id === shellStyle);
  }
  return { row, sync };
}

export function sheet(parent: HTMLElement, title: string, className: string) {
  const dialog = document.createElement('dialog');
  dialog.className = 'modal-sheet ' + className;
  dialog.setAttribute('aria-label', title);
  const header = document.createElement('header');
  const close = button('✕', () => dialog.close(), 'close-button');
  close.setAttribute('aria-label', '关闭');
  const content = document.createElement('div');
  content.className = 'modal-body';
  header.append(close);
  dialog.append(header, content);
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  parent.append(dialog);
  return { dialog, header, content };
}

// Small enamel-style illustrations shared by the shelf, molds and catalog.
const illustrations = {
  cat_paw: `<path fill="#fff4eb" stroke="#ed9ca3" d="M10 26C0 15 10 6 17 12Q23 -1 31 12C41 6 48 20 38 26C47 46 2 46 10 26Z"/>
    <g fill="#ff89a5"><ellipse cx="14" cy="19" rx="4" ry="5"/><ellipse cx="24" cy="15" rx="4" ry="5"/>
    <ellipse cx="34" cy="19" rx="4" ry="5"/><path d="M14 32Q24 14 34 32Q35 39 24 36Q13 39 14 32"/></g>`,
  pudding: `<path fill="#ffdb77" stroke="#d38739" d="M10 14Q24 6 38 14L43 34C43 43 5 43 5 34Z"/>
    <path fill="#bb592c" d="M9 16C6 5 42 5 39 16Q38 20 33 20Q32 29 28 22L27 20Q12 21 9 16"/>
    <path stroke="#ffe6b0" d="M15 13L22 12"/><circle fill="#fb5872" cx="28" cy="9" r="5"/>`,
  berry: `<path fill="#fc5372" stroke="#c03557" d="M6 20C5 3 43 3 42 20Q39 35 24 43Q9 35 6 20"/>
    <path fill="#68a970" d="M24 9Q12 3 12 6L18 11L10 16L21 15L25 21L29 14L39 16L31 10L35 4Z"/>
    <path stroke="#ffdd99" d="M13 21v2m8 2v2m11 -6v2m-5 8v2"/>`,
  slime_pool: `<path fill="#a396fa" stroke="#7765c9" d="M4 31Q6 18 13 16C22 0 36 11 38 23C60 43 -1 45 4 31Z"/>
    <path stroke="#8ffbff" fill="none" d="M9 31C19 37 46 25 26 22Q16 21 18 26"/>
    <path fill="#ffed8a" d="M30 7L33 13L40 15L33 18L30 24L27 18L20 15L27 13Z"/>`,
  cloud_bear: `<path fill="#fff4dc" stroke="#d2997e" d="M8 21C0 10 12 1 18 11H30C38 0 49 12 40 21C52 49 -5 49 8 21Z"/>
    <path stroke="#73463f" stroke-width="4" d="M16 24v1m16 -1v1"/><ellipse fill="#edc197" cx="24" cy="31" rx="8" ry="6"/>
    <path stroke="#854c36" d="M22 29h4l-2 3Z"/>`,
  waffle: `<g transform="rotate(-15 24 24)"><rect x="6" y="7" width="36" height="35" rx="9" fill="#a95530"/>
    <rect x="6" y="5" width="36" height="34" rx="9" fill="#ffc062"/>
    <path stroke="#a05830" stroke-linecap="square" stroke-width="6" stroke-dasharray="1 9"
      d="M14 13h21M14 22h21M14 31h21"/></g>`,
};

export function toyArt(toy: ToyDefinition) {
  return `<svg class="toy-art" viewBox="0 0 48 48" aria-hidden="true" stroke-width="2"
    stroke-linejoin="round" stroke-linecap="round">${illustrations[toy.shape]}</svg>`;
}

export function toyLabel(toy: ToyDefinition) {
  return `${toyArt(toy)}<span><i class="toy-dot" style="background:${toy.material.accentColor}"></i>${toy.name}</span>`;
}
