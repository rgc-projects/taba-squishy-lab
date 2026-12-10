export class SplashView {
  readonly root: HTMLDivElement;

  constructor(parent: HTMLElement, onStart: () => void) {
    this.root = document.createElement('div');
    this.root.className = 'splash-overlay';
    this.root.innerHTML = `
      <div class="splash-top">
        <span class="splash-version">v1.0.0</span>
      </div>
      <div class="splash-center">
        <div class="splash-badge" aria-hidden="true">🐾</div>
        <h1 class="splash-title">软软捏捏屋</h1>
        <p class="splash-subtitle">
          把指尖的治愈捏进掌心<br />
          隔袋硅胶猫爪 · 脆皮咔嚓破壳 · 慢回弹布丁 · 星空啵啵爆珠
        </p>
        <div class="splash-progress-wrap">
          <div class="splash-progress-fill"></div>
        </div>
        <button type="button" class="splash-cta" data-action="start">点击进入手作屋</button>
        <div class="splash-audio-tip">建议开启声音以获得更沉浸的 ASMR 解压体验</div>
      </div>
      <div class="splash-notice">
        《健康游戏忠告》：抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。
      </div>
    `;

    const btn = this.root.querySelector<HTMLButtonElement>('[data-action="start"]')!;
    btn.addEventListener('click', () => {
      this.hide();
      onStart();
    });

    parent.appendChild(this.root);
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
