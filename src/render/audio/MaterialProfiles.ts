import type { ShellAudioKind, ToyDefinition } from '../../core/types';

export const AUDIO_BANK_COUNTS = {
  bag_loop: 3, silicone_loop: 2, slime_loop: 2, foam_loop: 1,
  bag_snap: 5, tap_choco: 4, tap_sugar: 3,
  choco_crack: 5, choco_buckle: 4, choco_flake: 4,
  sugar_crack: 4, icing_crack: 4,
  ceramic_clink: 5, silicone_peel: 5, slime_pop: 5, foam_exhale: 2,
  pour: 1, sprinkle: 2, tray_set: 2,
} as const;

export type Bank = keyof typeof AUDIO_BANK_COUNTS;
export type Profile = ToyDefinition['audioProfile'];
export const unit = (n: number) => Math.max(0, Math.min(1, n));

export interface BedProfile {
  bank: Extract<Bank, `${string}_loop`>;
  type: 'lowpass' | 'bandpass';
  minHz: number;
  maxHz: number;
  baseRate: number;
  velocityPitch: number;
}

interface Material extends BedProfile {
  release: 'silicone_peel' | 'foam_exhale' | 'squish';
  accent: Bank;
}

export const bag: BedProfile = {
  bank: 'bag_loop', type: 'lowpass', minHz: 3200, maxHz: 8200, baseRate: .96, velocityPitch: .11,
};

export const materials: Record<Profile, Material> = {
  silicone: {
    bank: 'silicone_loop', type: 'lowpass', minHz: 980, maxHz: 3200, baseRate: .96, velocityPitch: .10,
    release: 'silicone_peel', accent: 'silicone_peel',
  },
  custard: {
    bank: 'slime_loop', type: 'lowpass', minHz: 640, maxHz: 2600, baseRate: .92, velocityPitch: .08,
    release: 'squish', accent: 'slime_pop',
  },
  crispy: {
    bank: 'silicone_loop', type: 'lowpass', minHz: 1350, maxHz: 3700, baseRate: .99, velocityPitch: .09,
    release: 'squish', accent: 'sugar_crack',
  },
  slime: {
    bank: 'slime_loop', type: 'lowpass', minHz: 1150, maxHz: 3900, baseRate: .95, velocityPitch: .13,
    release: 'silicone_peel', accent: 'slime_pop',
  },
  foam: {
    bank: 'foam_loop', type: 'lowpass', minHz: 800, maxHz: 3500, baseRate: .92, velocityPitch: .09,
    release: 'foam_exhale', accent: 'foam_exhale',
  },
  biscuit: {
    bank: 'foam_loop', type: 'bandpass', minHz: 1100, maxHz: 4100, baseRate: .98, velocityPitch: .10,
    release: 'foam_exhale', accent: 'icing_crack',
  },
};

interface Crust {
  tap: Bank;
  crack: Bank;
  buckle: Bank;
  shatter: Bank;
  flake: Bank;
  bands: readonly number[];
}

export const shells: Record<ShellAudioKind, Crust> = {
  choco: {
    tap: 'tap_choco', crack: 'choco_crack', buckle: 'choco_buckle', shatter: 'choco_crack',
    flake: 'choco_flake', bands: [290, 760, 1840],
  },
  sugar: {
    tap: 'tap_sugar', crack: 'sugar_crack', buckle: 'sugar_crack', shatter: 'sugar_crack',
    flake: 'ceramic_clink', bands: [1100, 2940, 5650],
  },
  icing: {
    tap: 'tap_choco', crack: 'icing_crack', buckle: 'icing_crack', shatter: 'icing_crack',
    flake: 'choco_flake', bands: [480, 1380, 3250],
  },
};
