import type { ShellAudioKind } from '../../core/types';
import type { FoleyOutput } from './AudioGraph';
import { shellBanks, WORKSHOP } from './AudioTiers';
import { materials, unit, type Bank, type Profile } from './MaterialProfiles';
import { releaseFoley } from './ReleaseFoley';
import { ShellFoley } from './ShellFoley';
import type { AudioMixProfile } from './SpatialMixer';
import { WorkshopFoley } from './WorkshopFoley';

type ShellCue = 'tap' | 'crack' | 'buckle' | 'shatter';
export type AuditionCue = Bank | `shell:${ShellCue}` | 'squish:impulse' | 'squish:strain' | 'squish:release_wobble'
  | 'bubble:pop' | 'bag:crinkle' | 'tool:spoon_hit' | 'tool:stamp_press' | 'tool:freeze_spray'
  | 'craft:glaze_coat' | 'craft:bag_seal' | 'craft:pour_fx' | 'craft:pour_state' | 'craft:sprinkle_fx' | 'craft:completed'
  | 'order:completed' | 'customer:delivered';

export interface AuditionOptions {
  pan?: number;
  intensity?: number;
  shellKind?: ShellAudioKind;
  toyProfile?: Profile;
}

export function auditionBanks(cue: AuditionCue, opts: AuditionOptions): readonly Bank[] {
  const toy = materials[opts.toyProfile ?? 'silicone'];
  switch (cue) {
    case 'shell:tap': case 'shell:crack': case 'shell:buckle': case 'shell:shatter':
      return shellBanks(opts.shellKind ?? 'choco');
    case 'squish:impulse': case 'squish:strain': return [toy.bank];
    case 'squish:release_wobble': return [toy.release === 'squish' ? 'slime_pop' : toy.release, toy.bank];
    case 'bubble:pop': return ['slime_pop'];
    case 'bag:crinkle': case 'craft:bag_seal': return ['bag_snap'];
    case 'tool:stamp_press': return ['foam_exhale'];
    case 'tool:spoon_hit': return ['ceramic_clink', opts.toyProfile === 'custard' ? 'custard_wobble' : 'slime_pop',
      ...(opts.shellKind ? shellBanks(opts.shellKind) : [])];
    case 'tool:freeze_spray': return ['sugar_crack', 'icing_crack', 'sprinkle'];
    case 'craft:glaze_coat': return ['pour', 'icing_crack'];
    case 'craft:pour_fx': case 'craft:pour_state': case 'craft:sprinkle_fx': case 'craft:completed':
    case 'order:completed': case 'customer:delivered': return WORKSHOP;
    default: return [cue];
  }
}

// Use the real event recipes, but isolate their haptics and cooldowns from play.
export function playAudition(out: FoleyOutput, profile: AudioMixProfile, cue: AuditionCue, opts: AuditionOptions) {
  const { now, player, body } = out;
  const x = Math.max(-1, Math.min(1, opts.pan ?? 0)), intensity = unit(opts.intensity ?? .9);
  if (!Number.isFinite(x) || !intensity) return false;
  const audioProfile = opts.toyProfile ?? 'silicone', toy = materials[audioProfile];
  const hit = { pos: { x: 0, y: 0, z: 0 }, intensity, audioKind: opts.shellKind ?? 'choco' };
  let played = false;
  const preview: FoleyOutput = {
    get now() { return out.now; },
    player: {
      play(bank, when, offset, gain, options) {
        const ok = player.play(bank, when, x + offset, gain * intensity, { ...options, priority: !options?.accent });
        played ||= ok;
        return ok;
      },
      whenReady: (_, start) => start(now),
    },
    body: {
      excite: (t, dx, bands, ms, gain) => body.excite(t, x + dx, bands, ms, gain * intensity),
      exhale: (t, dx, sec, gain) => body.exhale(t, x + dx, sec, gain * intensity),
    },
  };
  const silent = { vibrate() {} };
  const shell = new ShellFoley(silent, () => preview, profile);
  const workshop = new WorkshopFoley(silent, () => preview);
  const play = preview.player.play;
  switch (cue) {
    case 'shell:tap': shell.tap(hit); break;
    case 'shell:crack': shell.crack(hit); break;
    case 'shell:buckle': shell.buckle(hit); break;
    case 'shell:shatter':
      shell.shatter(hit);
      // The soundboard has no simulated dish. Preview two separate contacts.
      shell.land({ ...hit, pos: { ...hit.pos, x: -.55 }, intensity: .82 }, .46);
      shell.land({ ...hit, pos: { ...hit.pos, x: .63 }, intensity: .53 }, .65);
      break;
    case 'tool:spoon_hit':
      if (opts.shellKind) shell.tap(hit);
      workshop.spoon({ ...hit, audioProfile, onSlime: audioProfile === 'slime', onShell: !!opts.shellKind }, !!opts.shellKind);
      break;
    case 'tool:stamp_press': workshop.stamp(hit); break;
    case 'tool:freeze_spray': workshop.freeze(); workshop.glaze(true); break;
    case 'craft:glaze_coat': workshop.glaze(false); break;
    case 'craft:bag_seal': workshop.seal({ sealed: true }); break;
    case 'craft:pour_fx': workshop.pour(); break;
    case 'craft:pour_state': workshop.pour(.22); break;
    case 'craft:sprinkle_fx': workshop.sprinkle(); break;
    case 'craft:completed': case 'order:completed': case 'customer:delivered': workshop.complete(); break;
    case 'bubble:pop': return play('slime_pop', now, 0, .5);
    case 'bag:crinkle': return play('bag_snap', now, 0, .19);
    case 'squish:impulse': case 'squish:strain': {
      const press = cue === 'squish:impulse';
      const hz = toy.minHz + (press ? 520 : intensity * (toy.maxHz - toy.minHz));
      return play(toy.bank, now, 0, .34, { rate: toy.baseRate, stroke: press ? .12 : .8, filter: [toy.type, hz] });
    }
    case 'squish:release_wobble':
      releaseFoley(preview, { audioProfile, pos: hit.pos, bagEnabled: false, shellIntact: 0, compression: .6,
        wobbleEnergy: .24, stretchAmount: 0 }, profile === 'v32_binaural', true);
      break;
    default: return play(cue, now, 0, .4, cue.endsWith('_loop') ? { stroke: .8 } : undefined);
  }
  return played;
}
