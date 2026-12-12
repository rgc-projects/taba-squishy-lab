import type { GameEventMap } from '../../core/EventBus';
import type { PlatformBridge } from '../../platform/PlatformBridge';
import type { FoleyOutput } from './AsmrAudioEngine';
import { shells } from './MaterialProfiles';

function tone(rate: number, lowpass?: number) {
  const filter: [BiquadFilterType, number] | undefined = lowpass ? ['lowpass', lowpass] : undefined;
  return { rate, fixedRate: true, filter };
}

const tuning = {
  choco: {
    tap: tone(.90, 1800), crack: tone(.88, 3000), buckle: tone(.84, 2600),
    secondary: tone(.80, 2400), shatter: tone(.84, 2800), flake: tone(.88, 1750),
  },
  icing: {
    tap: tone(1.02, 2400), crack: tone(.94, 4800), buckle: tone(.94, 4500),
    secondary: tone(.90, 4000), shatter: tone(.94, 4500), flake: tone(.94, 2200),
  },
  sugar: {
    tap: tone(.98, 4000), crack: tone(.98), buckle: tone(.98),
    secondary: tone(.94), shatter: tone(.98), flake: { filter: ['highpass', 1600] as [BiquadFilterType, number] },
  },
};

export class ShellFoley {
  private nextCrack = 0;
  private nextShatter = 0;
  private quietUntil = 0;

  constructor(private readonly platform: PlatformBridge, private readonly output: () => FoleyOutput | undefined) {}

  reset() {
    this.nextCrack = this.nextShatter = this.quietUntil = 0;
  }

  busy(now: number) { return now < this.quietUntil; }

  tap({ pos, intensity, audioKind }: GameEventMap['shell:tap']) {
    this.platform.vibrate('ui');
    const out = this.output();
    if (!out) return;
    const { now, player, body } = out;
    const shell = shells[audioKind];
    this.quietUntil = Math.max(this.quietUntil, now + .085);
    const gain = audioKind === 'choco' ? .22 + .20 * intensity
      : (audioKind === 'icing' ? .22 : .20) + .18 * intensity;
    const played = player.play(shell.tap, now, pos.x, gain, tuning[audioKind].tap);
    if (!played) body.excite(now, pos.x, shell.bands, 5, gain);
  }

  crack({ pos, intensity, audioKind }: GameEventMap['shell:crack']) {
    const out = this.output();
    // Neighboring hairlines must not replace the heavy pulse of a shatter.
    if (out && out.now < this.nextCrack) return;
    this.platform.vibrate('crack');
    if (!out) return;
    const { now, player, body } = out;
    this.nextCrack = now + .038;
    this.quietUntil = now + .095;
    const shell = shells[audioKind];
    const gain = audioKind === 'choco' ? .24 + .28 * intensity : .22 + .26 * intensity;
    const played = player.play(shell.crack, now, pos.x, gain, tuning[audioKind].crack);
    if (!played) body.excite(now, pos.x, shell.bands, 4, gain);
  }

  buckle({ pos, audioKind }: GameEventMap['shell:buckle']) {
    this.platform.vibrate('crack');
    const out = this.output();
    if (!out) return;
    const { now, player, body } = out;
    const shell = shells[audioKind];
    this.nextCrack = now + .038;
    this.quietUntil = now + .16;
    const sound = tuning[audioKind];
    const played = player.play(shell.buckle, now, pos.x, .46, sound.buckle);
    if (!played) body.excite(now, pos.x, shell.bands, 8, .46);
    const delay = audioKind === 'choco' ? .042 : .040;
    player.play(shell.crack, now + delay, pos.x - .12, .16, { ...sound.secondary, accent: true });
  }

  shatter({ pos, audioKind }: GameEventMap['shell:shatter']) {
    const out = this.output();
    if (out && out.now < this.nextShatter) return;
    this.platform.vibrate('shatter');
    if (!out) return;
    const { now, player, body } = out;
    this.nextCrack = this.nextShatter = now + .038;
    this.quietUntil = now + .2;
    const shell = shells[audioKind];
    const sound = tuning[audioKind];
    const chocolate = audioKind === 'choco';
    const gain = chocolate ? .54 : .48;
    const played = player.play(shell.shatter, now, pos.x, gain, sound.shatter);
    if (!played) body.excite(now, pos.x, shell.bands, 6, gain);
    const count = 2 + Math.floor(Math.random() * (chocolate ? 3 : 2));
    for (let i = 0; i < count; i++) {
      const delay = .055 + .185 * (i + Math.random() * .72) / count;
      const x = pos.x * .75 + (i % 2 ? 1 : -1) * (.2 + Math.random() * .58);
      const drop = chocolate ? .18 - i * .025 : audioKind === 'icing' ? .13 : .08 - i * .015;
      player.play(shell.flake, now + delay, x, drop, sound.flake);
    }
  }
}
