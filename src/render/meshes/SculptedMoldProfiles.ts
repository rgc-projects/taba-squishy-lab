import * as T from 'three';

const { abs, exp, sin, cos, hypot, PI } = Math;
const smooth = T.MathUtils.smoothstep;

// Each sample stores its pigment mixture independently of the current palette.
export class Sample {
  x = 0;
  y = 0;
  z = 0;
  accent = 0;
  milk = 0;
  value = 1;
  paint = new T.Color();
  mix = 0;
  gloss = 0;

  tint(color: number, mix: number) {
    this.paint.setHex(color);
    this.mix = mix;
  }
}

export function toast(s: Sample, x: number, y: number, z: number) {
  // Concentrate samples around the bevel of the pat, keeping cube edges welded.
  const focus = (t: number) => t * (1 - .34 * smooth(y, .45, 1) * (1 - smooth(abs(t), .39, .8)));
  x = focus(x);
  z = focus(z);
  // Give the loaf a pinched waist under the two rising shoulders on the -Z edge.
  const round = (x ** 8 + y ** 8 + z ** 8) ** (-1 / 8);
  const u = x * round, v = y * round, w = z * round;
  const waist = exp(-42 * (w + .32) ** 2);
  const crown = .131 * exp(-21 * u * u) + .139 * u ** 4;
  s.x = u * (.9 + .1 * exp(-14 * (w + .692) ** 2) - .044 * waist);
  s.z = w + crown * smooth(-w, .22, 1);

  // Roll the crust over both faces and press a fine seam around the crumb.
  const edge = (u ** 8 + w ** 8) ** (1 / 8);
  const seam = exp(-760 * (edge - .816) ** 2);
  const rim = exp(-370 * (edge - .9) ** 2);
  const grain = sin(43 * u + 18 * w) * sin(67 * w - 29 * u);
  const top = smooth(v, .62, .94);
  s.accent = smooth(edge, .765, .872);
  s.milk = .63 * (1 - s.accent);
  s.y = .414 * (1 + v) + top * (.056 * (1 - edge ** 2) + .024 * rim - .021 * seam);
  s.value = 1 - .185 * seam + .053 * grain + s.accent * (.24 * rim - .14 * (1 - abs(v)));

  // A rounded pat with a bevel, a thin irregular puddle and a runnel of butter.
  const a = s.x * .987 - s.z * .16, b = s.x * .16 + s.z * .987;
  const d = (a ** 8 + b ** 8) ** (1 / 8);
  const melt = d + .024 * sin(14 * a - 5 * b) + .012 * sin(31 * b + 8 * a);
  const drip = ((a - .1) / .118) ** 2 + ((b - .326) / .18) ** 2;
  const pool = top * Math.max(1 - smooth(melt, .29, .397), 1 - smooth(drip, .34, 1));
  const pat = top * (1 - smooth(d, .204, .284));
  s.y += .014 * pool + .102 * pat;
  s.tint(0xffe26a, .68 * pool + (1 - .68 * pool) * pat);
  s.value += (1 - s.value) * pat - .127 * pool * (1 - pat) - .5 * pat * (1 - pat);
  s.gloss = pool;
}

export function bunny(s: Sample, x: number, y: number, z: number) {
  // A squashed bun with a flat contact patch, full jowls and two soft cheek pads.
  const cheeks = exp(-11 * (abs(x) - .599) ** 2 - 10 * (y + .132) ** 2);
  s.x = x * (1 - .091 * y + .048 * cheeks);
  s.y = Math.max(0, .29 + .343 * y);
  s.z = z * (1 + .122 * cheeks * smooth(z, .06, .57));
  s.milk = .24 * cheeks;
  if (y <= 0) return;

  // Lift two elliptical crown patches. Keep the tips round above narrow
  // stems, then flare back out to meet the head tangentially at each root.
  const u = abs(x) - .416, v = z + .082;
  const q = hypot(u / .401, v / .382);
  if (q >= 1) return;
  const lift = 1 - smooth(q, 0, 1);
  const cap = .485 * sin(Math.min(1, q / .343) * PI / 2);
  const stem = cap - .079 * smooth(q, .32, .68);
  const scale = T.MathUtils.lerp(stem / (q || 1), 1, smooth(q, .67, 1));
  const bend = .162 * lift ** 1.35;
  s.x += Math.sign(x) * (u * (scale - 1) + bend);
  s.y += (1 - s.y) * lift;
  s.z += v * (scale - 1) - .051 * lift;
  const inner = (u * scale / .133) ** 2 + ((lift - .58) / .365) ** 2;
  const hollow = (1 - smooth(inner, .15, 1.19)) * smooth(v, 0, .056);
  s.z -= .071 * hollow;
  s.tint(0xff96b2, .82 * hollow);
  s.gloss = .55 * hollow;
}

// Revolve matching halves through a rolled lip, a fluted almond foot and a
// round bead of ganache. Each join has its own latitude to keep the trim crisp.
const halfRows = 39, slices = 160;
function macaron(s: Sample, row: number, a: number) {
  const j = abs(row);
  let radius: number, h: number;
  if (j <= 7) {
    const t = j * 1.24 / 7;
    h = .184 * sin(t) / sin(1.24);
    radius = .842 + .158 * cos(t);
    s.accent = 1;
    s.milk = .81 - .37 * sin(t) ** 4;
    s.gloss = .66;
    s.value = 1 - .27 * sin(t) ** 5;
  } else if (j <= 16) {
    const t = (j - 7) / 9, bulge = sin(PI * t) ** .92;
    const phase = 29 * a + .61 * sin(9 * a) + .73 * t * Math.sign(row);
    const folds = .022 * sin(phase) + .011 * cos(53 * a - 3 * t) + .009 * sin(17 * a + 11 * t);
    radius = .89 + .005 * t + bulge * (.055 + folds);
    h = .184 + .197 * t + .012 * bulge * cos(19 * a - 2 * t);
    s.accent = .62 - .3 * bulge;
    s.milk = .11 * bulge;
    s.value = .61 + .32 * bulge + 4 * folds;
  } else if (j <= 20) {
    const t = .35 + (j - 16) * (PI / 2 - .35) / 4;
    radius = .973 - .078 * (1 - sin(t)) / (1 - sin(.35));
    h = .468 - .087 * cos(t) / cos(.35);
    s.accent = .37 * (1 - sin(t));
    s.value = .71 + .29 * sin(t);
    s.gloss = .8 * sin(t);
  } else {
    const t = (j - 20) * PI / (2 * (halfRows - 20));
    radius = .973 * cos(t);
    h = .468 + .532 * sin(t) * (1 + .18 * cos(t) ** 2);
    s.gloss = .8;
  }
  s.x = radius * cos(a);
  s.z = radius * sin(a);
  s.y = .5 + .5 * h * Math.sign(row);
}

export function macaronMesh(samples: Sample[], mobile = false) {
  // One shared vertex at either pole and modular indexing around each ring.
  const segs = mobile ? 72 : slices;
  const indices: number[] = [];
  for (let row = -halfRows; row <= halfRows; row++) {
    const pole = abs(row) === halfRows, start = samples.length;
    for (let i = 0; i < (pole ? 1 : segs); i++) {
      const sample = new Sample();
      macaron(sample, row, i * 2 * PI / segs);
      samples.push(sample);
    }
    if (row === -halfRows) continue;
    const first = row === 1 - halfRows;
    for (let i = 0; i < segs; i++) {
      const next = (i + 1) % segs;
      const a = start - segs + i, b = start - segs + next;
      if (!first) indices.push(a, pole ? start : start + i, b);
      if (!pole) indices.push(first ? 0 : b, start + i, start + next);
    }
  }
  return new Uint16Array(indices);
}
