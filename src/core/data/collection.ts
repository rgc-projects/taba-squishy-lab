import type { PostcardStampId } from '../types';

// Catalog order is the reward sequence. The blank option is never a prize.
export const POSTCARD_STAMPS = [
  { id: 'sakura_wax', name: '樱花火漆', icon: '✿', wax: '#b73558' },
  { id: 'golden_paw', name: '鎏金猫爪', icon: '🐾', wax: '#a15b16' },
  { id: 'celadon_seal', name: '青瓷篆印', icon: '瓷', wax: '#21746b' },
  { id: 'starlight_ribbon', name: '星光绶带', icon: '✦', wax: '#424e9c' },
  { id: 'master_atelier', name: '工坊大师', icon: '♛', wax: '#44283c' },
] as const satisfies readonly { id: Exclude<PostcardStampId, 'none'>; name: string; icon: string; wax: string }[];
