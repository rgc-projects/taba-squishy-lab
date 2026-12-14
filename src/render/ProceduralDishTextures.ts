import type { DishSkinId } from '../core/types';
import type { StudioVisualProfile } from './profiles/VisualProfileRegistry';

export const DISH_SWATCHES: Record<DishSkinId, { bg: string; rim: string; accent: string }> = {
  ivory_gold: { bg: '#fff7e9', rim: '#eaa579', accent: '#fff0cb' },
  sakura_lace: { bg: '#ffe9e8', rim: '#c17664', accent: '#f393ac' },
  celadon_crackle: { bg: '#bae1cf', rim: '#96674a', accent: '#69a699' },
  starry_cobalt: { bg: '#fffcf5', rim: '#d69b43', accent: '#173b86' },
  gingham_picnic: { bg: '#fff5d9', rim: '#c47e47', accent: '#f39c74' },
  obsidian_gilt: { bg: '#20212a', rim: '#e9bc73', accent: '#44424c' },
};

const turn = Math.PI * 2;
type Point = [number, number];

export function drawDishSurface(c: CanvasRenderingContext2D, size: number, profile: StudioVisualProfile,
  skin: DishSkinId): void {
  const { bg, rim, accent } = skin === 'ivory_gold'
    ? { ...DISH_SWATCHES[skin], bg: profile.dish, rim: profile.rim } : DISH_SWATCHES[skin];
  let seed = 731;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  c.save();
  c.translate(size / 2, size / 2);
  c.scale(size / 768, size / 768);
  c.fillStyle = bg;
  c.fillRect(-384, -384, 768, 768);

  function wash(stops: [number, string][]) {
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 384);
    for (const [at, color] of stops) g.addColorStop(at, color);
    c.fillStyle = g;
    c.fillRect(-384, -384, 768, 768);
  }
  function circle(r: number, color: string | CanvasGradient, width = 0, x = 0, y = 0) {
    c.beginPath();
    c.arc(x, y, r, 0, turn);
    if (width) {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke();
    } else {
      c.fillStyle = color;
      c.fill();
    }
  }
  function around(count: number, radius: number, draw: (index: number) => void) {
    for (let i = 0; i < count; i++) {
      c.save();
      c.rotate(i * turn / count);
      c.translate(0, -radius);
      draw(i);
      c.restore();
    }
  }
  const foil = c.createRadialGradient(-285, -290, 0, -285, -290, 800);
  [rim, '#fff1bd', rim, '#fff8d6', rim, '#ffdf91', rim].forEach((color, i) => foil.addColorStop(i / 6, color));

  if (skin === 'celadon_crackle') {
    wash([[0, '#daf3e4'], [.68, bg], [.86, accent], [.97, '#c6e6d4'], [1, rim]]);
    // Bisect irregular panes. Each new fracture terminates against an older one.
    function split(a: Point, b: Point): Point {
      const t = .29 + random() * .42;
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    }
    function craze(a: Point, b: Point, d: Point, e: Point, depth: number) {
      if (!depth || (depth < 4 && random() < .19)) return;
      const p = split(a, b), q = split(d, e);
      c.beginPath();
      c.moveTo(...p);
      c.lineTo(...q);
      c.strokeStyle = depth > 5 ? '#32625664' : '#315c5740';
      c.lineWidth = .85 + depth * .08;
      c.stroke();
      craze(b, d, q, p, depth - 1);
      craze(e, a, p, q, depth - 1);
    }
    c.save();
    c.rotate(.42);
    craze([-480,-430], [445,-495], [490,495], [-465,440], 10);
    c.restore();
    circle(374, rim + '80', 1.5);
  } else if (skin === 'obsidian_gilt') {
    wash([[0, accent], [.66, bg], [.9, '#12111a'], [1, '#514942']]);
    c.strokeStyle = foil;
    c.lineJoin = 'round';
    function vein(x: number, y: number, angle: number, count: number, width: number) {
      for (let i = 0; i < count; i++) {
        const direction = angle + random() * 1.3 - .65;
        c.beginPath();
        c.moveTo(x, y);
        x += Math.sin(direction) * 15;
        y += Math.cos(direction) * 15;
        c.lineTo(x, y);
        c.lineWidth = width * (.45 + random());
        c.stroke();
        if (width > 2 && i % 9 === 4) vein(x, y, angle + (random() < .5 ? 1 : -1), 9, 1.25);
      }
    }
    around(5, 390, i => vein(0, 0, random() - .5, i === 2 ? 54 : 13 + i, 2.7));
    circle(363, foil, 1.4);
  } else if (skin === 'gingham_picnic') {
    c.fillStyle = accent + '8a';
    for (let i = -360; i < 384; i += 60) {
      c.fillRect(i, -384, 30, 768);
      c.fillRect(-384, i, 768, 30);
    }
    wash([[0, bg + '00'], [.7, bg + '12'], [.91, bg]]);
    around(36, 345, () => circle(34, rim + '68'));
    around(36, 345, () => circle(32, '#fff9e7'));
    circle(362, rim, 2);
  } else if (skin === 'sakura_lace') {
    wash([[0, '#fff7ed'], [.72, bg], [.93, '#f6bac7'], [1, bg]]);
    circle(359, '#fffaf5', 15);
    around(64, 350, () => {
      circle(17, '#fffaf5', 3);
      circle(4, accent, 0, 0, -9);
      circle(2.5, '#fffaf5', 0, 0, 10);
    });
    around(16, 307, i => {
      c.rotate(i * .7);
      around(5, 11, () => {
        circle(8, '#ec719276');
        circle(4, '#ffebeb9c', 0, 0, -3);
      });
      circle(4, rim);
    });
    around(32, 301, i => {
      c.rotate(i * 1.3);
      c.scale(.52, 1);
      circle(8, accent + '9c', 0, 47, 12);
    });
  } else if (skin === 'starry_cobalt') {
    circle(337, accent, 63);
    circle(300, accent, 2);
    circle(309, foil, 2);
    around(112, 360, () => circle(2.4, '#ffe6a7'));
    around(40, 335, i => {
      if (i % 4 === 0) {
        circle(14, '#ffdf83');
        circle(12, accent, 0, 5, -4);
      } else {
        const r = i % 2 ? 7 : 14;
        c.beginPath();
        c.moveTo(0, -r);
        for (const [x, y] of [[r,0], [0,r], [-r,0], [0,-r]]) c.quadraticCurveTo(0, 0, x, y);
        c.fillStyle = '#ffeda5';
        c.fill();
      }
    });
  } else circle(356, rim, 1.6);

  wash([[0, '#ffffff10'], [.78, '#ffffff00'], [.89, '#56232d16'],
    [.97, skin === 'obsidian_gilt' ? '#ffffff19' : '#ffffff51'], [1, rim]]);
  if (skin === 'celadon_crackle') circle(381, rim, 6);
  else circle(373, foil, skin === 'obsidian_gilt' ? 9 : 5);
  c.restore();
}
