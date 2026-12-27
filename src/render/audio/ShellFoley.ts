import type { GameEventMap } from '../../core/EventBus';
import type { PlatformBridge } from '../../platform/PlatformBridge';
import type { FoleyOutput } from './AudioGraph';
import { shells, unit } from './MaterialProfiles';
import type { AudioMixProfile } from './SpatialMixer';

type Impact = Pick<GameEventMap['shell:tap'], 'pos' | 'intensity' | 'audioKind'>;

function playback(rate: number, lowpass?: number) {
  const filter: [BiquadFilterType, number] | undefined = lowpass ? ['lowpass', lowpass] : undefined;
  return { rate, fixedRate: true, filter };
}

const tuning = {
  choco: {
    tap: playback(.90, 1800), crack: playback(.88, 3000), buckle: playback(.84, 2600),
    secondary: playback(.80, 2400), shatter: playback(.84, 2800), flake: playback(.88, 1750),
  },
  icing: {
    tap: playback(1.02, 2400), crack: playback(.94, 4800), buckle: playback(.94, 4500),
    shatter: playback(.94, 4500), flake: playback(.94, 2200),
  },
  sugar: {
    tap: playback(.98, 4000), crack: playback(.98), buckle: playback(.98),
    shatter: playback(.98), flake: { filter: ['highpass', 1600] as [BiquadFilterType, number] },
  },
};

export class ShellFoley {
  private nextImpact = 0;
  private nextCrack = 0;
  private nextShatter = 0;
  private quietUntil = 0;
  private detail = 0;

  constructor(private readonly platform: Pick<PlatformBridge, 'vibrate'>,
    private readonly output: () => FoleyOutput | undefined, private profile: AudioMixProfile = 'v32_binaural') {}

  setProfile(profile: AudioMixProfile) {
    this.profile = profile;
  }

  private impact(kind: Impact['audioKind'], stage: 'tap' | 'crack', intensity: number) {
    const base = tuning[kind][stage];
    if (this.profile === 'v31_classic') return base;
    // Anchor the calibrated cutoffs at a firm .9 press; sugar's open snap has more air.
    const hz = (base.filter?.[1] ?? 7600) * (1 + .25 * (unit(intensity) - .9));
    const rate = base.rate * (.96 + Math.random() * .08);
    return playback(kind === 'choco' ? Math.max(.86, Math.min(.93, rate)) : rate, hz);
  }

  reset() {
    this.detail++;
    this.nextImpact = this.nextCrack = this.nextShatter = this.quietUntil = 0;
  }

  private guardClock(now: number) {
    // Defensive guard: if an AudioContext clock ever jumps backwards on mobile
    // recovery, never let a stale future gate silence subsequent shell hits.
    if (Math.max(this.nextImpact, this.nextCrack, this.nextShatter, this.quietUntil) - now > 1) {
      this.nextImpact = this.nextCrack = this.nextShatter = this.quietUntil = 0;
    }
  }

  busy(now: number) { return now < this.quietUntil; }

  tap({ pos, intensity, audioKind }: Impact) {
    const out = this.output();
    if (out) this.guardClock(out.now);
    if (out && out.now < this.nextImpact) return;
    this.platform.vibrate('ui');
    if (!out) return;
    this.nextImpact = out.now + .032;
    const { now, player, body } = out;
    const shell = shells[audioKind];
    this.quietUntil = Math.max(this.quietUntil, now + .085);
    const gain = audioKind === 'choco' ? .22 + .20 * intensity
      : (audioKind === 'icing' ? .22 : .20) + .18 * intensity;
    const played = player.play(shell.tap, now, pos.x, gain, this.impact(audioKind, 'tap', intensity));
    if (!played) body.excite(now, pos.x, shell.bands, 5, gain);
  }

  crack({ pos, intensity, audioKind }: Impact) {
    const out = this.output();
    if (out) this.guardClock(out.now);
    // Neighboring hairlines must not replace the heavy pulse of a buckle or shatter,
    // and rapid hairline cracks throttle only other cracks rather than swallowing a buckle.
    if (out && out.now < Math.max(this.nextImpact, this.nextCrack)) return;
    this.platform.vibrate('crack');
    if (!out) return;
    const { now, player, body } = out;
    this.nextCrack = now + .038;
    this.quietUntil = now + .095;
    const shell = shells[audioKind];
    const gain = audioKind === 'choco' ? .24 + .28 * intensity : .22 + .26 * intensity;
    const played = player.play(shell.crack, now, pos.x, gain, this.impact(audioKind, 'crack', intensity));
    if (!played) body.excite(now, pos.x, shell.bands, 4, gain);
  }

  buckle({ pos, audioKind }: Impact) {
    const out = this.output();
    if (out) this.guardClock(out.now);
    if (out && out.now < this.nextImpact) return;
    this.platform.vibrate('crack');
    if (!out) return;
    const { now, player, body } = out;
    const shell = shells[audioKind];
    // One crunch per staggered pair leaves two voices for falling crumbs.
    this.nextImpact = now + .13;
    this.quietUntil = now + .16;
    const layered = this.profile === 'v32_binaural' && audioKind !== 'choco';
    const primary = layered ? playback(.90, audioKind === 'icing' ? 2400 : 3200) : tuning[audioKind].buckle;
    const gain = layered ? .40 : .46;
    const played = player.play(shell.buckle, now, pos.x, gain, { ...primary, priority: true });
    if (!played) body.excite(now, pos.x, shell.bands, 8, gain);
    if (audioKind === 'choco') {
      player.play(shell.crack, now + .042, pos.x - .12, .13, { ...tuning.choco.secondary, accent: true });
    } else if (layered && played) {
      // Give a same-tick shatter or recoat first refusal on this shared crack bank.
      const detail = ++this.detail, x = pos.x + (pos.x > 0 ? -.15 : .15);
      const when = out.now + .026;
      queueMicrotask(() => {
        if (detail !== this.detail || this.output()?.player !== player || this.profile !== 'v32_binaural') return;
        player.play(shell.crack, when, x, .14, { ...tuning[audioKind].crack, accent: true });
      });
    }
  }

  shatter({ pos, audioKind }: Pick<Impact, 'pos' | 'audioKind'>) {
    const out = this.output();
    if (out) this.guardClock(out.now);
    if (out && out.now < this.nextShatter) return;
    this.detail++;
    this.platform.vibrate('shatter');
    if (!out) return;
    const { now, player, body } = out;
    this.nextImpact = this.nextShatter = now + .09;
    this.quietUntil = now + .2;
    const shell = shells[audioKind];
    const sound = tuning[audioKind];
    const chocolate = audioKind === 'choco';
    const gain = chocolate ? .54 : .48;
    const played = player.play(shell.shatter, now, pos.x, gain, { ...sound.shatter, priority: true });
    if (!played) body.excite(now, pos.x, shell.bands, 6, gain);
  }

  land({ pos, intensity, audioKind }: Impact, delay = 0) {
    const out = this.output();
    if (!out) return;
    const peak = audioKind === 'choco' ? .19 : audioKind === 'icing' ? .15 : .09;
    const gain = peak * (.18 + .82 * unit(intensity));
    out.player.play(shells[audioKind].flake, out.now + delay, pos.x, gain,
      { ...tuning[audioKind].flake, accent: true });
  }
}
