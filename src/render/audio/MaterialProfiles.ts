import type { ShellAudioKind, ToyDefinition } from '../../core/types';

export const AUDIO_BANK_COUNTS = {
  bag_loop: 3, silicone_loop: 2, slime_loop: 2, foam_loop: 1,
  custard_loop: 2, custard_wobble: 3, slime_strand: 3,
  bag_snap: 5, tap_choco: 4, tap_sugar: 3,
  choco_crack: 5, choco_buckle: 4, choco_flake: 4,
  sugar_crack: 4, icing_crack: 4,
  ceramic_clink: 5, silicone_peel: 5, slime_pop: 5, foam_exhale: 2,
  pour: 1, sprinkle: 2, tray_set: 2,
} as const;

export type Bank = keyof typeof AUDIO_BANK_COUNTS;
export type Profile = ToyDefinition['audioProfile'];
export const unit = (n: number) => Math.max(0, Math.min(1, n));

// Calibrated separately from the impact banks: contact level, sustained texture,
// and sensitivity to slow changes in the shape of the material.
export const touchMix = {
  silicone: { onset: 1.38, bed: 1.49, settle: 1.18 },
  custard:  { onset: 1.28, bed: 1.27, settle: .98 },
  crispy:   { onset: 1.16, bed: 1.26, settle: .84 },
  slime:    { onset: 1.35, bed: 1.14, settle: 1.36 },
  foam:     { onset: 1.24, bed: 1.37, settle: 1.48 },
  biscuit:  { onset: 1.12, bed: 1.19, settle: .82 },
} satisfies Record<Profile, { onset: number; bed: number; settle: number }>;

export interface BedProfile {
  bank: Extract<Bank, `${string}_loop`>;
  type: 'lowpass' | 'bandpass';
  minHz: number;
  maxHz: number;
  baseRate: number;
  velocityPitch: number;
  tensionPitch?: number;
  compressionPitch?: number;
}

interface Material extends BedProfile {
  release: 'silicone_peel' | 'foam_exhale' | 'custard_wobble' | 'slime_strand' | 'squish';
  accent: Bank;
}

export const bag: BedProfile = {
  bank: 'bag_loop', type: 'lowpass', minHz: 3200, maxHz: 8200, baseRate: .96, velocityPitch: .11,
};

export const materials: Record<Profile, Material> = {
  silicone: {
    bank: 'silicone_loop', type: 'lowpass', minHz: 980, maxHz: 3200, baseRate: .96, velocityPitch: .10,
    tensionPitch: -.16, compressionPitch: -.085,
    release: 'silicone_peel', accent: 'silicone_peel',
  },
  custard: {
    bank: 'custard_loop', type: 'lowpass', minHz: 710, maxHz: 2050, baseRate: .91, velocityPitch: .075,
    tensionPitch: -.07, compressionPitch: -.065,
    release: 'custard_wobble', accent: 'custard_wobble',
  },
  crispy: {
    bank: 'silicone_loop', type: 'lowpass', minHz: 1350, maxHz: 3700, baseRate: .99, velocityPitch: .09,
    release: 'squish', accent: 'sugar_crack',
  },
  slime: {
    bank: 'slime_loop', type: 'lowpass', minHz: 1350, maxHz: 4500, baseRate: .93, velocityPitch: .10,
    tensionPitch: .13, compressionPitch: -.035,
    release: 'slime_strand', accent: 'slime_pop',
  },
  foam: {
    bank: 'foam_loop', type: 'lowpass', minHz: 1200, maxHz: 4300, baseRate: .9, velocityPitch: .06,
    tensionPitch: -.045, compressionPitch: .13,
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
