import { SHELL_BY_ID, TOY_BY_ID } from '../../core/data/toys';
import type { EventBus } from '../../core/EventBus';
import type { ShellAudioKind, StudioMode } from '../../core/types';
import type { AudioBank } from './AudioBank';
import { materials, shells, type Bank, type Profile } from './MaterialProfiles';

export interface AudioSelection {
  audioProfile?: Profile;
  bagEnabled?: boolean;
  shellEnabled?: boolean;
  shellAudioKind?: ShellAudioKind;
  mode?: StudioMode;
}

export const WORKSHOP: readonly Bank[] = ['pour', 'sprinkle', 'tray_set', 'ceramic_clink'];
const SPOON: Bank[] = ['ceramic_clink', 'tap_choco', 'tap_sugar'];

function toyBanks(profile: Profile, bag: boolean): Bank[] {
  const { bank, release } = materials[profile];
  const banks: Bank[] = [bank, 'slime_pop', 'foam_exhale'];
  banks.push(release === 'custard_wobble' || release === 'slime_strand' ? release : 'silicone_peel');
  if (bag) banks.push('bag_loop', 'bag_snap');
  return banks;
}

export function shellBanks(kind: ShellAudioKind): Bank[] {
  const { tap, crack, buckle, shatter, flake } = shells[kind];
  return [...new Set([tap, crack, buckle, shatter, flake])];
}

export function initialBanks(selection: AudioSelection): Bank[] {
  const { audioProfile = 'silicone', bagEnabled = true, shellEnabled, shellAudioKind = 'choco', mode } = selection;
  const banks = toyBanks(audioProfile, bagEnabled);
  if (shellEnabled) banks.push(...shellBanks(shellAudioKind));
  if (mode === 'craft') banks.push(...WORKSHOP);
  return banks;
}

export function bindAudioTiers(bus: EventBus, getBank: () => AudioBank | undefined) {
  const request = (banks: readonly Bank[]) => {
    const bank = getBank();
    if (bank && banks.some(id => !bank.hasRequested(id))) void bank.ensure(banks);
  };
  const workshop = () => request(WORKSHOP);
  const toy = (profile: Profile, bag: boolean) => request([...toyBanks(profile, bag), materials[profile].accent]);
  return [
    bus.on('toy:changed', ({ toyId, bagEnabled }) => {
      const { audioProfile, defaultBag } = TOY_BY_ID[toyId];
      toy(audioProfile, bagEnabled ?? defaultBag);
    }),
    bus.on('diy:updated', ({ recipe }) => {
      toy(TOY_BY_ID[recipe.toyId].audioProfile, recipe.bagEnabled);
      if (recipe.shellEnabled) request(shellBanks(SHELL_BY_ID[recipe.shellStyle].audioKind));
    }),
    bus.on('shell:reset', e => request(shellBanks(e.audioKind))),
    bus.on('shell:tap', e => request(shellBanks(e.audioKind))),
    bus.on('craft:glaze_coat', e => request(shellBanks(SHELL_BY_ID[e.styleId].audioKind))),
    bus.on('tool:freeze_spray', e => request(shellBanks(SHELL_BY_ID[e.styleId].audioKind))),
    bus.on('tool:changed', ({ tool }) => { if (tool === 'spoon') request(SPOON); }),
    bus.on('tool:spoon_hit', () => request(SPOON)),
    bus.on('mode:changed', ({ mode }) => { if (mode === 'craft') workshop(); }),
    bus.on('craft:pour_fx', workshop),
    bus.on('craft:pour_state', workshop),
    bus.on('craft:sprinkle_fx', workshop),
    bus.on('craft:completed', workshop),
    bus.on('order:completed', workshop),
    bus.on('customer:delivered', workshop),
  ];
}
