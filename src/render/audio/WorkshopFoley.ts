import type { GameEventMap } from '../../core/EventBus';
import type { PlatformBridge } from '../../platform/PlatformBridge';
import type { FoleyOutput } from './AudioGraph';
import { unit } from './MaterialProfiles';

export class WorkshopFoley {
  private nextPour = 0;
  private nextSprinkle = 0;
  private nextComplete = 0;
  private sealed = false;

  constructor(private readonly platform: Pick<PlatformBridge, 'vibrate'>, private readonly output: () => FoleyOutput | undefined) {}

  resetClock() { this.nextPour = this.nextSprinkle = this.nextComplete = 0; }

  spoon({ pos, intensity, onShell, onSlime, audioProfile }: GameEventMap['tool:spoon_hit'], shellBusy: boolean) {
    const out = this.output();
    if (!out) return;
    const { player, now } = out;
    const gain = .12 + .1 * unit(intensity);
    if (onShell) {
      player.play('ceramic_clink', now, pos.x, gain * 1.35);
      // A normal shell contact has already played its material-specific tap.
      if (!shellBusy) player.play('tap_sugar', now, pos.x, .16, { accent: true });
    } else if (onSlime) {
      player.play('slime_pop', now, pos.x, gain, { rate: .87, filter: ['lowpass', 2200] });
    } else {
      player.play('ceramic_clink', now, pos.x, gain * .74, { filter: ['lowpass', 2600] });
      if (audioProfile === 'custard') {
        player.whenReady(['custard_wobble'], start => {
          if (start - now > .09) return;
          player.play('custard_wobble', Math.max(start, now + .045), pos.x, .17,
            { rate: 1.12, filter: ['lowpass', 1650], accent: true, recovery: true });
        });
      }
    }
  }

  stamp({ pos, intensity }: Pick<GameEventMap['tool:stamp_press'], 'pos' | 'intensity'>) {
    this.platform.vibrate('poke');
    const out = this.output();
    out?.player.play('foam_exhale', out.now, pos.x, .16 + .11 * unit(intensity),
      { stroke: .19, filter: ['lowpass', 1800] });
  }

  freeze() {
    this.platform.vibrate('pour');
    const out = this.output();
    if (!out) return;
    const { player, body, now } = out;
    body.exhale(now, 0, .65, .016);
    player.play('sugar_crack', now + .14, -.32, .1, { accent: true });
    player.play('sprinkle', now + .26, .38, .13, { rate: 1.08, accent: true });
    player.play('sugar_crack', now + .39, .08, .065, { rate: 1.04, accent: true });
  }

  glaze(freezeSpray: boolean) {
    const out = this.output();
    if (!out) return;
    const { player, now } = out;
    if (!freezeSpray && !player.play('pour', now, .1, .2, { rate: .94, rise: .065 })) {
      // In play mode a coating can precede the first visit to the workshop.
      player.play('silicone_peel', now, .1, .12, { rate: .94, rise: .065 });
    }
    player.play('icing_crack', now + .55, -.08, .09, { filter: ['lowpass', 3300], accent: true });
  }

  seal({ sealed }: Pick<GameEventMap['craft:bag_seal'], 'sealed'>) {
    if (sealed && !this.sealed) {
      const out = this.output();
      out?.player.play('bag_snap', out.now, .22, .28, { rate: 1.06 });
    }
    this.sealed = sealed;
  }

  pourState({ active, completed }: GameEventMap['craft:pour_state']) {
    if (completed) this.complete();
    // The initial pour_fx still provides a single haptic when sound is muted.
    else if (active && this.output()) this.pour(.22);
  }

  pour(gain = .38) {
    const out = this.output();
    if (out && out.now < this.nextPour) return;
    this.platform.vibrate('pour');
    if (!out) return;
    this.nextPour = out.now + .5;
    out.player.whenReady(['pour'], start => out.player.play('pour', start, -.12, gain, { rate: .96, rise: .09 }));
  }

  sprinkle() {
    const out = this.output();
    if (out && out.now < this.nextSprinkle) return;
    this.platform.vibrate('ui');
    if (!out) return;
    this.nextSprinkle = out.now + .32;
    const { player } = out;
    player.whenReady(['sprinkle'], start => {
      player.play('sprinkle', start, -.44, .27);
      player.play('sprinkle', start + .135, .44, .17, { accent: true });
    });
  }

  complete() {
    const out = this.output();
    // Finishing a craft can complete the current order on the same frame.
    if (out && out.now < this.nextComplete) return;
    this.platform.vibrate('craft');
    if (!out) return;
    const { player, now } = out;
    this.nextComplete = now + .22;
    player.whenReady(['tray_set', 'ceramic_clink'], start => {
      player.play('tray_set', start, 0, .39, { rate: .94 });
      player.play('ceramic_clink', start + .07, -.32, .12, { filter: ['lowpass', 3900], accent: true });
      player.play('ceramic_clink', start + .155, .32, .09, { filter: ['lowpass', 3400], accent: true });
    });
  }
}
