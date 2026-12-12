import type { PlatformBridge } from '../../platform/PlatformBridge';
import type { FoleyOutput } from './AsmrAudioEngine';

export class WorkshopFoley {
  private nextPour = 0;
  private nextSprinkle = 0;
  private nextComplete = 0;

  constructor(private readonly platform: PlatformBridge, private readonly output: () => FoleyOutput | undefined) {}

  pour() {
    const out = this.output();
    if (out && out.now < this.nextPour) return;
    this.platform.vibrate('pour');
    if (!out) return;
    this.nextPour = out.now + .5;
    out.player.play('pour', out.now, -.12, .38, { rate: .96, rise: .09 });
  }

  sprinkle() {
    const out = this.output();
    if (out && out.now < this.nextSprinkle) return;
    this.platform.vibrate('ui');
    if (!out) return;
    this.nextSprinkle = out.now + .32;
    const { player, now } = out;
    player.play('sprinkle', now, -.44, .27);
    player.play('sprinkle', now + .135, .44, .17, { accent: true });
  }

  complete() {
    const out = this.output();
    // Finishing a craft can complete the current order on the same frame.
    if (out && out.now < this.nextComplete) return;
    this.platform.vibrate('craft');
    if (!out) return;
    const { player, now } = out;
    this.nextComplete = now + .22;
    player.play('tray_set', now, 0, .39, { rate: .94 });
    player.play('ceramic_clink', now + .07, -.32, .12, { filter: ['lowpass', 3900], accent: true });
    player.play('ceramic_clink', now + .155, .32, .09, { filter: ['lowpass', 3400], accent: true });
  }
}
