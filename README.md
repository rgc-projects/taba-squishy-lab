# 软软捏捏屋 (`taba-squishy-lab`)

一款基于 **Three.js + WebGL2 + Web Audio 颗粒拟音** 打造的 3D 解压捏捏 & 流体史莱姆手作游戏，支持手机 5 指多点触控与 **Cloudflare Workers Static Assets** 一键部署。

## 核心特性

- **1:1 粘塑性大形变捏泥引擎（`SculptClayEngine`）**：支持按压塌陷、大幅度 1:1 黏手拉扯、对称平滑双指对捏、慢回弹呼吸复原与「橡皮泥保形」一键切换。
- **80×80 流体平流史莱姆池（`SlimeFluidField`）**：2.5D 高度场 + 半拉格朗日流彩平流 + 5-tap 镜面平滑滤波，划出深邃光亮的厚泥指沟与大理石拉丝。
- **5 款爆款解压玩具**：樱花肉垫 Taba 猫爪（52×36 丝滑透明隔袋）、脆皮糖壳草莓（高反差白糖霜 Voronoi 裂纹 + 3D 碎片飞溅）、慢回弹焦糖布丁、星空爆珠水晶史莱姆、万物皆可捏定制软团子（支持本地照片上传印制）。
- **24 条真实 CC0 ASMR 拟音颗粒引擎**：实时随机切片、速度联动变调、近场双耳立体声场（`StereoPanner`）与移动端触感震动，音频来源详见 `public/audio/asmr/LICENSE.txt`。
- **企业级模块化架构**：纯逻辑内核（`src/core/`）零 DOM 依赖、开发期 `F9` 物理特效实验室生产打包 0 字节剔除、多端竖/横屏自适应与离线存档码导入导出。

## 本地开发与手机局域网测试

```bash
npm install
npm run dev
```

`vite.config.ts` 默认监听 `0.0.0.0:5178`，启动后同 Wi-Fi 下的手机浏览器可直接访问终端输出的局域网 `Network` 地址测试 2~5 指多点捏捏。

## 质量门禁

```bash
npm run check
```

依次执行 `tsc --noEmit`、Vitest 核心物理/存档单测、Vite 生产构建以及 `scripts/check-prod-bundle.mjs`（校验 0 字节 DEV 残留与包体红线）。

## 部署到 Cloudflare Workers

仓库已内置标准 [wrangler.jsonc](./wrangler.jsonc)（Workers Static Assets + SPA 路由），支持以下两种方式直接部署：

1. **Cloudflare Dashboard 绑定 GitHub 自动部署（推荐）**
   - 在 Cloudflare 控制台选择 **Workers & Pages → Create → Import a repository**，选中 `rgc-projects/taba-squishy-lab`。
   - **Build command**: `npm run build`
   - **Deploy command**: `npx wrangler deploy`
   - 推送 `main` 分支即自动构建上线。

2. **本地命令行直接部署**
   ```bash
   npx wrangler login
   npm run deploy
   ```
