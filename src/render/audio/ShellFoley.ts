import type { GameEventMap } from '../../core/EventBus';
import type { PlatformBridge } from '../../platform/PlatformBridge';
import type { FoleyOutput } from './AsmrAudioEngine';
import { shells } from './MaterialProfiles';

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
    const gain = .22 + .27 * intensity;
    player.play(shell.tap, now, pos.x, gain, { rate: audioKind === 'icing' ? 1.12 : 1 });
    body.excite(now, pos.x, shell.bands, 5, gain);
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
    const gain = .21 + .38 * intensity;
    player.play(shell.crack, now, pos.x, gain);
    body.excite(now, pos.x, shell.bands, 4, gain);
  }

  buckle({ pos, audioKind }: GameEventMap['shell:buckle']) {
    this.platform.vibrate('crack');
    const out = this.output();
    if (!out) return;
    const { now, player, body } = out;
    const shell = shells[audioKind];
    this.nextCrack = now + .038;
    this.quietUntil = now + .16;
    player.play(shell.buckle, now, pos.x, .54, { rate: audioKind === 'choco' ? .9 : .78 });
    player.play(shell.crack, now + .032, pos.x - .12, .19, { accent: true });
    player.play(shell.crack, now + .078, pos.x + .14, .12, { accent: true });
    player.play('slime_pop', now + .048, pos.x, .18, { rate: .74, filter: ['lowpass', 980], accent: true });
    body.excite(now, pos.x, shell.bands, 8, .54);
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
    player.play(shell.shatter, now, pos.x, .71, { rate: 1.04 });
    body.excite(now, pos.x, shell.bands, 6, .71);
    const count = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i++) {
      const delay = .045 + .195 * (i + Math.random() * .72) / count;
      const x = pos.x * .75 + (i % 2 ? 1 : -1) * (.2 + Math.random() * .58);
      player.play('ceramic_clink', now + delay, x, .19 - i * .023);
    }
  }
}
