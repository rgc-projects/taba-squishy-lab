import type { PlatformBridge } from '../../platform/PlatformBridge';
import type { FoleyOutput } from './AsmrAudioEngine';

export class WorkshopFoley {
  private nextComplete = 0;

  constructor(private readonly platform: PlatformBridge, private readonly output: () => FoleyOutput | undefined) {}

  pour() {
    this.platform.vibrate('pour');
    const out = this.output();
    out?.player.play('pour', out.now, -.12, .53, { rate: .96, rise: .09 });
  }

  sprinkle() {
    this.platform.vibrate('ui');
    const out = this.output();
    if (!out) return;
    const { player, now } = out;
    player.play('sprinkle', now, -.44, .32);
    player.play('sprinkle', now + .135, .44, .23);
  }

  complete() {
    const out = this.output();
    // Finishing a craft can complete the current order on the same frame.
    if (out && out.now < this.nextComplete) return;
    this.platform.vibrate('craft');
    if (!out) return;
    const { player, now } = out;
    this.nextComplete = now + .22;
    player.play('tray_set', now, 0, .48, { rate: .94 });
    player.play('ceramic_clink', now + .07, -.32, .12, { filter: ['highpass', 2800] });
    player.play('ceramic_clink', now + .155, .32, .09, { filter: ['highpass', 3400] });
  }
}
