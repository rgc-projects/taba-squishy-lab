import type {
  AddinDef, DiyRecipe, GameSettings, GlazePalette, MaterialFinishDef, SavedRecipe,
  SoftBodyMaterialParams, ToyDefinition, ToyId, ToyMaterialPreset,
} from '../types';

function palette(id: string, name: string, baseColor: string, accentColor: string,
  sssColor: string, shellColor: string): GlazePalette {
  return { id, name, baseColor, accentColor, sssColor, shellColor };
}

export const GLAZE_PALETTES: readonly GlazePalette[] = [
  palette('peach_sakura', '蜜桃樱花', '#ffbacd', '#ff749b', '#ffe2ce', '#ff8bad'),
  palette('strawberry_candy', '草莓硬糖', '#ff4967', '#a91750', '#ff9e82', '#e3224c'),
  palette('caramel_custard', '焦糖蛋奶', '#ffdf86', '#ae4e20', '#fff1be', '#cd6927'),
  palette('nebula_soda', '星云汽水', '#6352e8', '#24e3ff', '#ff8bf4', '#955aff'),
  palette('matcha_cream', '抹茶鲜奶', '#b7db86', '#588447', '#ffffcf', '#88b153'),
  palette('taro_velvet', '香芋丝绒', '#cfaff5', '#9266cf', '#ffdaee', '#b384ed'),
  palette('mango_jelly', '芒果果冻', '#ffbc35', '#ff702e', '#fff38c', '#ff962d'),
  palette('milk_cloud', '牛乳云朵', '#fff5e7', '#e7b193', '#ffdfdc', '#facba0'),
  palette('blueberry_milk', '蓝莓奶昔', '#aac7ff', '#6656b9', '#f2d9ff', '#888aea'),
  palette('cocoa_waffle', '可可华夫', '#c67a3b', '#562516', '#ffe3b2', '#b15f2c'),
];

export const MATERIAL_FINISHES: readonly MaterialFinishDef[] = [
  { id: 'translucent_jelly', name: '透亮果冻', transmissionDelta: .2, roughness: .16,
    clearcoat: .94, sheen: .05, recoveryMult: .85, wobbleMult: 1.1 },
  { id: 'milky_cream', name: '柔滑奶油', transmissionDelta: -.18, roughness: .36,
    clearcoat: .54, sheen: .24, recoveryMult: 1, wobbleMult: .92 },
  { id: 'velvet_flocking', name: '细绒植绒', transmissionDelta: -.85, roughness: .91,
    clearcoat: .02, sheen: .95, recoveryMult: 1.35, wobbleMult: .35 },
  { id: 'memory_foam', name: '慢回弹海绵', transmissionDelta: -1, roughness: .83,
    clearcoat: .05, sheen: .32, recoveryMult: 2.6, wobbleMult: 0 },
];

export const ADDIN_CATALOG: readonly AddinDef[] = [
  { id: 'none', name: '纯色', colors: [], count: 0 },
  { id: 'holo_glitter', name: '幻彩碎闪', colors: ['#fffabb', '#93ffff', '#ffc8ff'], count: 180 },
  { id: 'boba_pearls', name: '黑糖珍珠', colors: ['#4f2751', '#804569'], count: 20 },
  { id: 'sugar_sprinkles', name: '彩糖针', colors: ['#ff4369', '#ffdc4d', '#58dac0', '#fff8e7'], count: 56 },
  { id: 'star_charms', name: '星月挂件', colors: ['#ffeb87', '#ffb5eb', '#85fffa'], count: 16 },
];

function byId<T extends { id: string }>(items: readonly T[]) {
  return Object.fromEntries(items.map(item => [item.id, item])) as Record<T['id'], T>;
}

export const GLAZE_BY_ID = byId(GLAZE_PALETTES);
export const FINISH_BY_ID = byId(MATERIAL_FINISHES);
export const ADDIN_BY_ID = byId(ADDIN_CATALOG);

export const TOY_CATALOG: readonly ToyDefinition[] = [
  {
    id: 'taba_paw', shape: 'cat_paw', name: '樱花猫爪', subtitle: '隔着沙沙响的袋子按下肉垫',
    bounds: { x: 1.48, y: .84, z: 1.36 }, defaultPaletteId: 'peach_sakura',
    defaultBag: true, defaultShell: false, defaultAddin: 'holo_glitter', hasBubbles: false, audioProfile: 'silicone',
    physics: { recoverySec: .93, wobbleFreq: 3.1, wobbleDamp: 5.4, wobbleAmp: .86,
      bulgeFactor: 1.04, brushScale: 1.08, plasticity: .21 },
    material: { baseColor: '#ffbacd', accentColor: '#ff749b', sssColor: '#ffe2ce',
      transmission: .31, roughness: .32, clearcoat: .6, ior: 1.42, opacity: .98, sheen: .18, defaultFinish: 'milky_cream' },
  },
  {
    id: 'custard_pudding', shape: 'pudding', name: '焦糖布丁', subtitle: '松手看焦糖顶晃个不停',
    bounds: { x: 1.35, y: .96, z: 1.35 }, defaultPaletteId: 'caramel_custard',
    defaultBag: false, defaultShell: false, defaultAddin: 'none', hasBubbles: false, audioProfile: 'custard',
    physics: { recoverySec: .73, wobbleFreq: 2.45, wobbleDamp: 3.7, wobbleAmp: .91,
      bulgeFactor: 1.12, brushScale: 1.12, plasticity: .12 },
    material: { baseColor: '#ffdf86', accentColor: '#ae4e20', sssColor: '#fff1be',
      transmission: .25, roughness: .25, clearcoat: .76, ior: 1.36, opacity: 1, sheen: .1, defaultFinish: 'milky_cream' },
  },
  {
    id: 'crystal_berry', shape: 'berry', name: '水晶草莓', subtitle: '先捏碎糖壳，再挤爆果汁泡泡',
    bounds: { x: 1.19, y: 1.05, z: 1.16 }, defaultPaletteId: 'strawberry_candy',
    defaultBag: false, defaultShell: true, defaultAddin: 'sugar_sprinkles', hasBubbles: true, audioProfile: 'crispy',
    physics: { recoverySec: 1.24, wobbleFreq: 3.8, wobbleDamp: 6, wobbleAmp: .52,
      bulgeFactor: .96, brushScale: .97, plasticity: .27 },
    material: { baseColor: '#ff4967', accentColor: '#a91750', sssColor: '#ff9e82',
      transmission: .54, roughness: .13, clearcoat: 1, ior: 1.48, opacity: .94, sheen: .08, defaultFinish: 'translucent_jelly' },
  },
  {
    id: 'galaxy_slime', shape: 'slime_pool', name: '星河史莱姆', subtitle: '指尖搅动星云和漂浮的小月亮',
    bounds: { x: 1.65, y: .32, z: 1.65 }, defaultPaletteId: 'nebula_soda',
    defaultBag: false, defaultShell: false, defaultAddin: 'star_charms', hasBubbles: true, audioProfile: 'slime',
    physics: { recoverySec: 2, wobbleFreq: 1.7, wobbleDamp: 7, wobbleAmp: .16,
      bulgeFactor: .87, brushScale: 1.18, plasticity: .66 },
    material: { baseColor: '#6352e8', accentColor: '#24e3ff', sssColor: '#ff8bf4',
      transmission: .42, roughness: .1, clearcoat: .98, ior: 1.33, opacity: .91, sheen: .2, defaultFinish: 'translucent_jelly' },
  },
  {
    id: 'cloud_bear', shape: 'cloud_bear', name: '云朵熊', subtitle: '慢慢回弹的牛乳棉花糖',
    bounds: { x: 1.41, y: 1.09, z: 1.13 }, defaultPaletteId: 'milk_cloud',
    defaultBag: false, defaultShell: false, defaultAddin: 'none', hasBubbles: false, audioProfile: 'foam',
    physics: { recoverySec: 1.95, wobbleFreq: 1, wobbleDamp: 9, wobbleAmp: 0,
      bulgeFactor: .69, brushScale: 1.15, plasticity: .73 },
    material: { baseColor: '#fff5e7', accentColor: '#e7b193', sssColor: '#ffdfdc',
      transmission: .04, roughness: .84, clearcoat: .04, ior: 1.38, opacity: 1, sheen: .33, defaultFinish: 'memory_foam' },
  },
  {
    id: 'waffle_biscuit', shape: 'waffle', name: '可可华夫饼', subtitle: '揉一揉松软的格子饼',
    bounds: { x: 1.52, y: .53, z: 1.29 }, defaultPaletteId: 'cocoa_waffle',
    defaultBag: false, defaultShell: false, defaultAddin: 'sugar_sprinkles', hasBubbles: false, audioProfile: 'biscuit',
    physics: { recoverySec: 1.55, wobbleFreq: 3.5, wobbleDamp: 8, wobbleAmp: .29,
      bulgeFactor: .81, brushScale: .94, plasticity: .46 },
    material: { baseColor: '#c67a3b', accentColor: '#562516', sssColor: '#ffe3b2',
      transmission: .02, roughness: .9, clearcoat: .02, ior: 1.44, opacity: 1, sheen: .78, defaultFinish: 'velvet_flocking' },
  },
];

export const TOY_BY_ID = byId(TOY_CATALOG);

export const DEFAULT_SETTINGS: GameSettings = {
  masterVolume: .82, asmrVolume: .9, hapticsEnabled: true,
  visualProfile: 'cream_atelier', highQuality: true, defaultTool: 'knead',
};

export function defaultRecipe(toyId: ToyId): DiyRecipe {
  const toy = TOY_BY_ID[toyId];
  return {
    toyId, paletteId: toy.defaultPaletteId, finish: toy.material.defaultFinish,
    addin: toy.defaultAddin, bagEnabled: toy.defaultBag, shellEnabled: toy.defaultShell,
    holdShape: false, softnessBias: 0, customImageDataUrl: null,
  };
}

export function savedRecipe({ customImageDataUrl: _image, ...recipe }: DiyRecipe): SavedRecipe {
  return recipe;
}

export function resolveMaterial(recipe: SavedRecipe): ToyMaterialPreset {
  const base = TOY_BY_ID[recipe.toyId].material;
  const { baseColor, accentColor, sssColor } = GLAZE_BY_ID[recipe.paletteId];
  const { transmissionDelta, roughness, clearcoat, sheen } = FINISH_BY_ID[recipe.finish];
  return { ...base, baseColor, accentColor, sssColor, roughness, clearcoat, sheen,
    transmission: Math.min(1, Math.max(0, base.transmission + transmissionDelta)) };
}

export function resolvePhysics(recipe: SavedRecipe): SoftBodyMaterialParams {
  const base = TOY_BY_ID[recipe.toyId].physics;
  const finish = FINISH_BY_ID[recipe.finish];
  return { ...base, recoverySec: base.recoverySec * finish.recoveryMult,
    wobbleAmp: Math.min(1, base.wobbleAmp * finish.wobbleMult),
    brushScale: base.brushScale * (1 + recipe.softnessBias * .5) };
}
