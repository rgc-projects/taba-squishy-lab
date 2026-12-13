// Offline edits of the shipped CC0 recordings. Run with Node and FFmpeg on PATH.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { statSync } from 'node:fs';

const cwd = fileURLToPath(new URL('../public/audio/asmr/', import.meta.url));
const rate = 48000, samples = sec => Math.round(sec * rate);
const raw = ['-ar', String(rate), '-ac', '1', '-f', 'f32le'];
function ff(args, input) {
  const bytes = execFileSync('ffmpeg', ['-loglevel', 'error', ...args], { cwd, input, maxBuffer: 4_000_000 });
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}
const read = name => ff(['-i', `${name}.mp3`, ...raw, 'pipe:1']);
const rms = data => Math.sqrt(data.reduce((s, y) => s + y * y, 0) / data.length);
const db = x => 20 * Math.log10(x);
const peak = data => data.reduce((v, y) => Math.max(v, Math.abs(y)), 0);
const clip = x => Math.min(1, Math.max(0, x));
const ease = x => .5 - .5 * Math.cos(Math.PI * clip(x));
const wet = read('pour_1'), gel = [read('silicone_loop_1'), read('silicone_loop_2')];
const folds = [read('slime_loop_1'), read('slime_loop_2')];

// Varispeed one continuous piece, with a cosine envelope on each end.
function layer(dst, source, at, offset, length, from, to, level, attack = .15, release = .45) {
  const n = samples(length), start = samples(at);
  let cursor = samples(offset);
  for (let i = 0; i < n; i++) {
    const index = Math.floor(cursor), t = i / n;
    if (index < 0 || index + 1 >= source.length || start + i >= dst.length) throw Error('Layer out of bounds');
    const y = source[index] + (source[index + 1] - source[index]) * (cursor - index);
    dst[start + i] += y * level * ease(t / attack) * ease((1 - t) / release);
    cursor += from + (to - from) * t;
  }
}

function master(name, mix, filter, target, loop = false) {
  const x = ff([...raw, '-i', 'pipe:0', '-af', filter, ...raw, 'pipe:1'], mix);
  // Smooth the slow volume contour without flattening the short gestures.
  if (loop) {
    const block = samples(.1), levels = [];
    for (let i = 0; i < x.length; i += block) levels.push(rms(x.subarray(i, i + block)));
    for (let i = 0; i < x.length; i++) {
      const t = Math.max(0, i / block - .5), k = Math.floor(t);
      const gain = levels[k] + ((levels[k + 1] ?? levels[k]) - levels[k]) * ease(t - k);
      x[i] /= Math.max(.01, gain);
    }
  }
  const gain = 10 ** (target / 20) / rms(x);
  for (let i = 0; i < x.length; i++) {
    const fade = ease(Math.min(i, x.length - 1 - i) / samples(.004));
    x[i] = .46 * Math.tanh(x[i] * gain / .46) * fade;
  }
  const trim = 10 ** (target / 20) / rms(x);
  ff([...raw, '-i', 'pipe:0', '-af', `volume=${trim}`, '-codec:a', 'libmp3lame', '-b:a', '112k', '-y', `${name}.mp3`], x);
  const decoded = read(name), edge = Math.max(peak(decoded.slice(0, 5)), peak(decoded.slice(-5)));
  const delta = db(rms(decoded.slice(-4800)) / rms(decoded.slice(0, 4800)));
  const level = db(rms(decoded));
  console.log(name, statSync(`${cwd}/${name}.mp3`).size, 'bytes, RMS', level.toFixed(2), 'peak', peak(decoded).toFixed(3),
    'edge', edge.toFixed(5), loop ? `wrap ${delta.toFixed(2)} dB` : '');
  if (peak(decoded) > .55 || edge > .001 || Math.abs(level - target) > 1 || (loop && Math.abs(delta) > 1)) {
    throw Error(`Check decoded levels: ${name}`);
  }
}

const custard = 'highpass=f=148,equalizer=f=385:t=q:w=1.15:g=3,lowpass=f=1400';
for (let i = 0; i < 2; i++) {
  const mix = new Float32Array(samples(2.9));
  layer(mix, gel[i], 0, .16, 2.9, .7, .81, .68, .003, .003);
  for (let j = 0; j < 5; j++) {
    layer(mix, wet, j * .49, .045 + ((i * 5 + j * 3) % 9) * .082, .94, .57, .66, .76, .36, .44);
    layer(mix, folds[(j + i) % 2], .11 + j * .49, .16 + .35 * j, .65, .69, .49, .4);
  }
  master(`custard_loop_${i + 1}`, mix, custard, -24.7, true);
}

for (let i = 0; i < 3; i++) {
  // Two diminishing lobes, separated by roughly half a pudding wobble.
  const wobble = new Float32Array(samples(.48));
  layer(wobble, wet, 0, .09 + .31 * i, .224, .79, .43, 1, .09, .66);
  layer(wobble, gel[i % 2], .015, .31 + i * .59, .38, .56, .82, .48, .16, .75);
  layer(wobble, wet, .192, .89 - .29 * i, .288, .5, .72, .46, .18, .8);
  master(`custard_wobble_${i + 1}`, wobble, custard, -25.7);

  // A stretched wet ribbon necks down into two small, irregular detachments.
  const strand = new Float32Array(samples(.34));
  layer(strand, folds[i % 2], 0, .28 + i * .83, .31, .64, 1.29, .83, .06, .54);
  layer(strand, folds[1 - i % 2], .105, 1.94 - .62 * i, .106, 1.09, 1.36, .74);
  layer(strand, folds[i % 2], .195 + i * .009, .17 + i * .51, .125, 1.19, .65, .55);
  master(`slime_strand_${i + 1}`, strand, 'highpass=f=390,equalizer=f=2010:t=q:w=1:g=3,lowpass=f=5200', -25.7);
}
