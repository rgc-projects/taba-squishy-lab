import type { VisualProfileId } from '../../core/types';

export interface StudioVisualProfile {
  id: VisualProfileId;
  name: string;
  subtitle: string;
  bgTop: string;
  bgBottom: string;
  fogColor: string;
  tableColor: string;
  dishColor: string;
  dishRimColor: string;
  keyLightColor: string;
  keyLightIntensity: number;
  fillLightColor: string;
  fillLightIntensity: number;
  rimLightColor: string;
  rimLightIntensity: number;
  ambientColor: string;
  ambientIntensity: number;
  exposure: number;
  darkUi: boolean;
}

export const VISUAL_PROFILES: Record<VisualProfileId, StudioVisualProfile> = {
  cream_studio: {
    id: 'cream_studio',
    name: '奶油手作屋',
    subtitle: '柔和自然日光与奶白瓷盘',
    bgTop: '#fcefe4',
    bgBottom: '#edd2be',
    fogColor: '#f3ddcc',
    tableColor: '#ebd4c2',
    dishColor: '#fffbf6',
    dishRimColor: '#e4b08e',
    keyLightColor: '#fff6ec',
    keyLightIntensity: 1.78,
    fillLightColor: '#ffd6e8',
    fillLightIntensity: 0.75,
    rimLightColor: '#ffc999',
    rimLightIntensity: 1.25,
    ambientColor: '#fae6d6',
    ambientIntensity: 0.56,
    exposure: 0.98,
    darkUi: false,
  },
  sakura_candy: {
    id: 'sakura_candy',
    name: '樱花糖果台',
    subtitle: '清透粉雾与梦幻马卡龙光泽',
    bgTop: '#fff0f7',
    bgBottom: '#f4d3ea',
    fogColor: '#f7deee',
    tableColor: '#fae4f2',
    dishColor: '#fff9fc',
    dishRimColor: '#f5b3d4',
    keyLightColor: '#fff5fa',
    keyLightIntensity: 2.1,
    fillLightColor: '#cde8ff',
    fillLightIntensity: 1.0,
    rimLightColor: '#ff9fd0',
    rimLightIntensity: 1.5,
    ambientColor: '#ffe8f4',
    ambientIntensity: 0.75,
    exposure: 1.08,
    darkUi: false,
  },
  midnight_cozy: {
    id: 'midnight_cozy',
    name: '深夜暖灯台',
    subtitle: '助眠护眼暗调与柔光台灯',
    bgTop: '#1f1c2e',
    bgBottom: '#312744',
    fogColor: '#262038',
    tableColor: '#2a243b',
    dishColor: '#3c3354',
    dishRimColor: '#c9a6ff',
    keyLightColor: '#ffe4c4',
    keyLightIntensity: 2.15,
    fillLightColor: '#8eb6ff',
    fillLightIntensity: 0.85,
    rimLightColor: '#ff9bd5',
    rimLightIntensity: 1.75,
    ambientColor: '#564a78',
    ambientIntensity: 0.65,
    exposure: 1.05,
    darkUi: true,
  },
};

export const VISUAL_PROFILE_LIST: StudioVisualProfile[] = Object.values(VISUAL_PROFILES);
