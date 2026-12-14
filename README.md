# 软软捏捏屋 3.0 · Atelier Collection V3.0 (`taba-squishy-lab`)

一款基于 **Three.js + WebGL2 + Web Audio 颗粒拟音** 打造的 3D 解压捏捏 & 流体史莱姆手作游戏，支持手机 5 指多点触控与 **Cloudflare Workers Static Assets** 一键部署。

## 核心特性

- **1:1 粘塑性大形变捏泥引擎（`SoftBodySculptEngine`）**：支持按压塌陷、大幅度 1:1 黏手拉扯、对称平滑双指对捏、慢回弹呼吸复原与「橡皮泥保形」一键切换。
- **80×80 流体平流史莱姆池（`SlimeFluidField`）**：2.5D 高度场 + 半拉格朗日流彩平流 + 5-tap 镜面平滑滤波，划出深邃光亮的厚泥指沟与大理石拉丝。
- **9 款雕塑模具**：樱花猫爪、焦糖布丁、水晶草莓、星河史莱姆、云朵熊、可可华夫饼、黄油厚吐司、法式夹心马卡龙、冰透软糖小兔。
- **DIY 浇注、淋釉、封袋**：调色、加料、定制照片，再从黑巧、草莓白巧、抹茶、琥珀冰糖、奶白糖霜、星空冰晶 6 款脆壳中挑选口味。成品可收入展示架。
- **6 款程序化瓷盘**：奶油描金、樱花蕾丝、汝窑冰裂、星夜青花、奶油格纹、曜黑流金均由 Canvas2D 绘制。描金瓷盘默认拥有，其余可在商店购买或通过 85 币不重复盲盒收藏。
- **每日招牌委托与明信片**：按本地日期刷新，交付可得 1.5 倍基础奖励和下一枚限定邮戳（共 5 枚）。可免费换单。分享时可选邮戳、保存 720×960 PNG 或复制 `TABA-` 配方口令。
- **71 条 48 kHz CC0 ASMR 重制录音**：实时切片、速度联动变调、HRTF V3.2 双耳空间声与移动端触感反馈。来源见 [录音授权说明](public/audio/asmr/LICENSE.txt)。
- **存档与调试**：纯逻辑内核 `src/core/` 不依赖 DOM 或 Three.js。导出 SQ3，兼容 SQ1 / SQ2 / SQ3。开发环境 `F9` 打开四页 Studio Lab（试音台、糖壳、物理、沙盒），生产构建剔除实验室。

## 本地开发与手机局域网测试

```bash
npm install
npm run dev
```

`vite.config.ts` 默认监听 `0.0.0.0:5178`，启动后同 Wi-Fi 下的手机浏览器可直接访问终端输出的局域网 `Network` 地址测试 2~5 指多点捏捏。

## 构建与质量门禁

```bash
npm run check
npm run build:wechat
node scripts/check-prod-bundle.mjs
npm run build
node scripts/check-prod-bundle.mjs
```

`check` 依次执行 `tsc --noEmit`、Vitest 和 `rgc build --target web`。`web`、`taptap`、`wechat` 分别使用 `npm run build`、`npm run build:taptap`、`npm run build:wechat`，各目标共用 `dist/`。发布前按 `rgc.config.ts` 配置平台 App ID 并检查产物无开发代码。Web 上限 3.5 MB，微信上限 2.0 MB，V3.0 的目标为单包小于 1.65 MB。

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
