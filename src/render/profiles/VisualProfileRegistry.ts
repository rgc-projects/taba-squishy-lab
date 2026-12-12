import type { VisualProfileId } from '../../core/types';

type Light = readonly [color: string, intensity: number];

export interface StudioVisualProfile {
  id: VisualProfileId;
  name: string;
  subtitle: string;
  backdrop: string;
  table: string;
  grain: 'linen' | 'terrazzo';
  dish: string;
  rim: string;
  key: Light;
  fill: Light;
  back: Light;
  sky: Light;
  motes: string;
  exposure: number;
  darkUi: boolean;
}

export const VISUAL_PROFILES: Record<VisualProfileId, StudioVisualProfile> = {
  cream_atelier: {
    id: 'cream_atelier', name: '奶油手作台', subtitle: '暖杏色亚麻与奶白瓷盘',
    backdrop: '#fff2e1', table: '#f0cba7', grain: 'linen', dish: '#fff7e9', rim: '#eaa579',
    key: ['#fff4df', 2.05], fill: ['#ffc7db', .74], back: ['#ffb783', 1.65],
    sky: ['#fff6ed', .68], motes: '#fff3ce', exposure: .92, darkUi: false,
  },
  sakura_patisserie: {
    id: 'sakura_patisserie', name: '樱花甜品屋', subtitle: '樱花水磨石与玫瑰珠光',
    backdrop: '#ffedf8', table: '#f4c7d9', grain: 'terrazzo', dish: '#ffe5ec', rim: '#e38ca7',
    key: ['#fff1fa', 2.1], fill: ['#ffcadf', .79], back: ['#c2aaff', 1.85],
    sky: ['#ffeafa', .75], motes: '#ffc4ed', exposure: .96, darkUi: false,
  },
  midnight_lofi: {
    id: 'midnight_lofi', name: '深夜治愈棚', subtitle: '琥珀暖灯与蓝紫萤火',
    backdrop: '#201935', table: '#302544', grain: 'linen', dish: '#62597a', rim: '#b7a7e5',
    key: ['#ffd097', 2.32], fill: ['#a391ff', 1.18], back: ['#66edff', 2.45],
    sky: ['#8871ce', .5], motes: '#9ffff4', exposure: .84, darkUi: true,
  },
};

export const VISUAL_PROFILE_LIST = Object.values(VISUAL_PROFILES);
