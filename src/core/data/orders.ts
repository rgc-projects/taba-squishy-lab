import type { CraftOrderDef } from '../types';

export const CRAFT_ORDERS: readonly CraftOrderDef[] = [
  {
    id: 'order_paw_bag', title: '袋里的小肉垫', hint: '选中「樱花猫爪」，点亮「🛍️ 密封袋」揉捏 4 秒',
    targetType: 'bag_knead', requiredToyId: 'taba_paw', targetCount: 4, rewardCoins: 35, rewardZen: 10,
  },
  {
    id: 'order_crispy_crack', title: '咔嚓糖衣', hint: '点亮「🍬 脆糖壳」，捏碎 6 块脆糖壳',
    targetType: 'shell_shatter', targetCount: 6, rewardCoins: 50, rewardZen: 15,
  },
  {
    id: 'order_boba_pop', title: '啵啵银河', hint: '切到「星河史莱姆」，直接按压挤破 8 颗泡泡爆珠',
    targetType: 'bubble_pop', requiredToyId: 'galaxy_slime', targetCount: 8, rewardCoins: 55, rewardZen: 15,
  },
  {
    id: 'order_stretch_jelly', title: '拉丝软糖', hint: '切到底部「🧲 拉扯」，拉长捏捏再松手 5 次',
    targetType: 'stretch_pull', targetCount: 5, rewardCoins: 45, rewardZen: 20,
  },
  {
    id: 'order_zen_squish', title: '云端午休', hint: '慢慢揉捏「云朵熊」，累计 10 秒',
    targetType: 'squish_time', requiredToyId: 'cloud_bear', targetCount: 10, rewardCoins: 70, rewardZen: 25,
  },
  {
    id: 'order_showcase', title: '小小设计师', hint: '进入「🧪 DIY工坊」，点「✨ 脱模收入展示架」完成 1 件作品',
    targetType: 'craft_save', targetCount: 1, rewardCoins: 60, rewardZen: 20,
  },
  {
    id: 'order_sculpt', title: '指尖雕塑', hint: '点亮底部「🧊 定型」（不回弹），塑形累计 5 秒',
    targetType: 'hold_shape', targetCount: 5, rewardCoins: 55, rewardZen: 20,
  },
  {
    id: 'order_waffle', title: '华夫茶点', hint: '揉捏「可可华夫饼」，累计 6 秒',
    targetType: 'squish_time', requiredToyId: 'waffle_biscuit', targetCount: 6, rewardCoins: 65, rewardZen: 25,
  },
];
