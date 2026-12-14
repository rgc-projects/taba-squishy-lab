import type { DishSkinId, VisualProfileId } from '../core/types';
import { DISH_SWATCHES, drawDishSurface } from '../render/ProceduralDishTextures';
import { VISUAL_PROFILES } from '../render/profiles/VisualProfileRegistry';

export function dishSwatch(id: DishSkinId) {
  return `<canvas class="dish-swatch" data-skin="${id}" width="160" height="160"
    style="outline:1px solid ${DISH_SWATCHES[id].rim}"></canvas>`;
}

export function paintDishSwatches(root: HTMLElement, profile: VisualProfileId) {
  for (const canvas of root.querySelectorAll<HTMLCanvasElement>('.dish-swatch')) {
    const id = canvas.dataset.skin as DishSkinId;
    const key = id === 'ivory_gold' ? profile : id;
    if (canvas.dataset.painted === key) continue;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    drawDishSurface(ctx, canvas.width, VISUAL_PROFILES[profile], id);
    canvas.dataset.painted = key;
  }
}
