import type { GameEventMap } from '../../core/EventBus';
import type { FoleyOutput } from './AudioGraph';
import { materials, unit } from './MaterialProfiles';

export function releaseFoley({ player, body, now }: FoleyOutput, e: GameEventMap['squish:release_wobble'],
  binaural: boolean, allowPop: boolean) {
  const material = materials[e.audioProfile];
  const compression = unit((e.compression ?? 0) * 1.5);
  const power = unit(Math.max(e.wobbleEnergy * 2.8, compression) + e.stretchAmount * .86);
  const x = e.pos.x;
  if (e.partial) {
    player.play(material.bank, now, x, .09 + .15 * unit(e.stretchAmount), {
      rate: e.slowRise ? .8 : .93, rise: e.slowRise ? .06 : .32, stroke: .18,
      filter: [material.type, material.minHz + 590], accent: true, recovery: true,
    });
    return;
  }
  if (material.release === 'foam_exhale' || e.slowRise) {
    // Memory foam has no wobble. Air displaced, not spring energy, drives the breath.
    const air = unit(power * (.86 + .32 * unit((e.holdSec ?? 0) / .75)));
    const played = player.play('foam_exhale', now, x, .105 + .265 * air, {
      rate: 1.22 - .36 * air, rise: -.12, filter: ['lowpass', 1650 + 2600 * air], recovery: true,
    });
    if (!played) body.exhale(now, x, .52 + .43 * air, .008 + .01 * air);
    return 'breath';
  }
  if (material.release === 'custard_wobble' || material.release === 'slime_strand') {
    if (power < .01) return;
    const strand = material.release === 'slime_strand';
    const pull = unit(e.stretchAmount);
    const played = player.play(material.release, now, x, (strand ? .13 : .15) + .21 * power, {
      rate: strand ? 1.06 - .32 * pull : 1.08 - .13 * power, rise: strand ? .09 + .44 * pull : -.08,
      filter: ['lowpass', strand ? 2400 + 2500 * pull : 1150 + 750 * power], recovery: true,
    });
    if (!played) player.play(material.bank, now, x, .24 * power,
      { rate: .84, stroke: .25, filter: ['lowpass', material.minHz + 800], recovery: true });
    return strand ? 'strand' : 'wobble';
  }
  const pulled = e.stretchAmount > .13;
  if (pulled || (material.release === 'silicone_peel' && power > .04)) {
    player.play('silicone_peel', now, x, .14 + .22 * power, {
      rate: pulled ? .94 - .16 * unit(e.stretchAmount) : 1.11 - .13 * power,
      rise: pulled ? .15 + .17 * power : -.06 * power, recovery: true,
      filter: binaural ? ['lowpass', 5400] : undefined,
    });
    if (!pulled && power > .4 && allowPop) {
      player.play(material.bank, now + .052, x, .12 * power,
        { rate: .82, rise: .32, stroke: .24, filter: ['lowpass', 1200], accent: true, recovery: true });
    }
    return 'peel';
  }
  if (power > .005 && allowPop && material.release === 'squish') {
    player.play('slime_pop', now, x, .08 + .14 * power, { rate: .8, filter: ['lowpass', 1350] });
    return 'pop';
  }
}
