import { POSTCARD_STAMPS } from '../core/data/collection';
import { ADDIN_BY_ID, FINISH_BY_ID, GLAZE_BY_ID, SHELL_BY_ID, TOY_BY_ID } from '../core/data/toys';
import { encodeRecipeCode } from '../core/RecipeCode';
import type { PostcardStampId, SavedRecipe, VisualProfileId } from '../core/types';

export interface PosterOptions {
  name: string;
  recipe: SavedRecipe;
  photoDataUrl: string | null;
  zenLevel: number;
  profile: VisualProfileId;
  squishCount?: number;
  stampId?: PostcardStampId;
}

const palettes = {
  cream_atelier: {
    paper: '#fffaf0', wash: '#ffdfca', foil: '#d8996e', ink: '#583446', accent: '#a04452', tint: '#ffe8dd',
  },
  sakura_patisserie: {
    paper: '#fff6f9', wash: '#ffcfe2', foil: '#e892aa', ink: '#61263e', accent: '#aa2458', tint: '#ffdfed',
  },
  midnight_lofi: {
    paper: '#261e3d', wash: '#584474', foil: '#e5bd8c', ink: '#fff2dc', accent: '#e1c6ff', tint: '#49375f',
  },
};

async function loadPhoto(url: string | null) {
  if (!url?.startsWith('data:image/')) return null;
  try {
    return await new Promise<HTMLImageElement | null>(resolve => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = url;
    });
  } catch { return null; }
}

function recipeLabels(r: SavedRecipe) {
  const labels = [TOY_BY_ID[r.toyId].name, GLAZE_BY_ID[r.paletteId].name, FINISH_BY_ID[r.finish].name];
  if (r.addin !== 'none') labels.push(ADDIN_BY_ID[r.addin].name);
  if (r.shellEnabled) labels.push(SHELL_BY_ID[r.shellStyle].name);
  if (r.bagEnabled) labels.push('Taba 密封袋');
  return labels;
}

function seal(ctx: CanvasRenderingContext2D, stampId: PostcardStampId) {
  const stamp = POSTCARD_STAMPS.find(s => s.id === stampId);
  if (!stamp) return;
  ctx.save();
  ctx.translate(589, 153);
  ctx.rotate(.18);
  const lacquer = ctx.createLinearGradient(-34, -58, 24, 61);
  [stamp.wax, '#ffc495', stamp.wax, stamp.wax, '#552237', stamp.wax].forEach((color, i) =>
    lacquer.addColorStop(i / 5, color));
  ctx.shadowColor = '#40112380';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = lacquer;
  ctx.beginPath();
  for (let i = 0; i <= 144; i++) {
    const angle = Math.PI * i / 72;
    const r = 62 + 2 * Math.cos(13 * angle) + 1.5 * Math.sin(7 * angle);
    ctx.lineTo(r * Math.cos(angle), r * Math.sin(angle));
  }
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 2;
  const gold = '#ffe6a7';
  for (const radius of [54, 35]) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fillStyle = stamp.wax;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = gold;
    ctx.stroke();
  }
  ctx.fillStyle = gold;
  ctx.font = 'bold 12px sans-serif';
  for (const [label, step, y] of [['ATELIER V3', .235, -44], ['· 限定邮戳 ·', -.305, 44]] as const) {
    [...label].forEach((ch, i) => {
      ctx.save();
      ctx.rotate((i - (label.length - 1) / 2) * step);
      ctx.fillText(ch, 0, y);
      ctx.restore();
    });
  }
  if (stampId === 'golden_paw') {
    for (const [x, y, r] of [[-18,-7,5], [-7,-16,6], [7,-16,6], [18,-7,5], [0,8,14]]) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.font = 'bold 39px serif';
    ctx.fillText(stamp.icon, 0, 2);
  }
  ctx.restore();
}

export async function renderPostcardPoster(opts: PosterOptions): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 960;
  const ctx = canvas.getContext('2d')!;
  const { paper, wash, foil, ink, accent, tint } = palettes[opts.profile];
  const sans = '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  function text(value: string, x: number, y: number, size: number, color: string, width = 600, font = sans) {
    ctx.fillStyle = color;
    ctx.font = `bold ${size}px ${font}`;
    ctx.fillText(value, x, y, width);
  }

  function box(x: number, y: number, w: number, h: number, r: number, fill: string, edge?: string) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  function sparkle(x: number, y: number, radius: number) {
    ctx.beginPath();
    ctx.moveTo(x, y - radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.quadraticCurveTo(x, y, x, y + radius);
    ctx.quadraticCurveTo(x, y, x - radius, y);
    ctx.quadraticCurveTo(x, y, x, y - radius);
    ctx.fillStyle = foil;
    ctx.fill();
  }

  function medallion() {
    const glaze = GLAZE_BY_ID[opts.recipe.paletteId];
    box(80, 96, 560, 560, 36, tint);
    box(187, 203, 346, 346, 173, paper, foil);
    box(201, 217, 318, 318, 159, paper, foil + '88');
    for (const [x, y, r] of [[301, 332, 20], [360, 307, 24], [419, 332, 20]]) {
      box(x - r, y - r, r * 2, r * 2, r, glaze.baseColor, glaze.accentColor);
    }
    box(299, 361, 122, 80, 40, glaze.baseColor, glaze.accentColor);
    box(323, 373, 32, 10, 5, '#ffffffaa');
    text('TABA ATELIER', 360, 477, 19, accent);
    sparkle(180, 263, 23);
    sparkle(536, 485, 18);
  }

  const background = ctx.createLinearGradient(0, 0, 720, 960);
  background.addColorStop(0, wash);
  background.addColorStop(.48, paper);
  background.addColorStop(1, wash);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 720, 960);
  box(18, 18, 684, 924, 41, paper + 'dd', foil);
  for (const x of [51, 669]) {
    sparkle(x, 88, 17);
    sparkle(x, 874, 17);
    sparkle(x, 112, 6);
    sparkle(x, 850, 6);
  }
  text('✦ 软软捏捏屋 · TABA ATELIER ✦', 266, 60, 24, accent, 386);
  box(477, 39, 163, 41, 21, tint, foil);
  text(`🌸 Zen Lv.${opts.zenLevel}`, 558, 60, 21, accent, 143);

  const photo = await loadPhoto(opts.photoDataUrl);
  ctx.save();
  ctx.shadowColor = '#38113230';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 9;
  box(74, 90, 572, 572, 42, paper, foil + '99');
  ctx.restore();
  ctx.save();
  box(80, 96, 560, 560, 36, tint);
  ctx.clip();
  const w = photo?.naturalWidth || photo?.width || 0, h = photo?.naturalHeight || photo?.height || 0;
  const side = Math.min(w, h);
  if (photo && side) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    try { ctx.drawImage(photo, (w - side) / 2, (h - side) / 2, side, side, 80, 96, 560, 560); }
    catch { medallion(); }
  } else medallion();
  if (opts.squishCount !== undefined) {
    box(461, 599, 160, 38, 19, paper + 'ef');
    text(`揉捏 ${opts.squishCount} 次`, 541, 619, 18, accent, 140);
  }
  ctx.restore();
  if (opts.stampId && opts.stampId !== 'none') seal(ctx, opts.stampId);

  text(opts.name, 360, 696, 38, ink, 578);
  ctx.font = `bold 20px ${sans}`;
  const chips = recipeLabels(opts.recipe).map(label => ({ label, width: Math.ceil(ctx.measureText(label).width) + 30 }));
  const span = (row: typeof chips) => row.reduce((sum, chip) => sum + chip.width + 10, -10);
  const half = Math.ceil(chips.length / 2);
  const rows = span(chips) <= 586 ? [chips] : [chips.slice(0, half), chips.slice(half)];
  rows.forEach((row, index) => {
    const scale = Math.min(1, 586 / span(row));
    let x = 360 - span(row) * scale / 2;
    const y = rows.length === 1 ? 758 : 737 + index * 41;
    for (const { label, width } of row) {
      const w = width * scale;
      box(x, y - 17, w, 34, 17, tint);
      text(label, x + w / 2, y + 1, 20, ink, w - 16);
      x += w + 10 * scale;
    }
  });

  box(80, 808, 560, 90, 24, paper, foil);
  text('同款配方口令', 360, 831, 19, accent);
  text(encodeRecipeCode(opts.recipe), 360, 870, 40, ink, 486, 'Consolas, monospace');
  text('DreamStar Studio · 逐梦星空工作室', 360, 920, 17, accent);
  return canvas.toDataURL('image/png');
}

export function downloadPoster(dataUrl: string, name: string): void {
  const safe = name.trim().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '');
  const link = document.createElement('a');
  link.download = `taba-${safe || 'postcard'}.png`;
  link.href = dataUrl;
  link.click();
}
