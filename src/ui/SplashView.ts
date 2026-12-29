export class SplashView {
  readonly root = document.createElement('div');

  constructor(parent: HTMLElement, onUserGesture: () => void, onEnter: () => void) {
    this.root.className = 'splash-overlay';
    this.root.innerHTML = `
      <div class="splash-stars" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
      <section class="splash-card glass" aria-labelledby="welcome">
        <p class="wordmark" lang="en">Taba Squishy Atelier</p>
        <h1 id="welcome">软软捏捏屋 <span>3.0</span></h1>
        <div class="highlights">
          <span><svg viewBox="0 0 24 24"><path d="M8 13V5a2 2 0 014 0v6l6 1q3 1 2 5l-2 4h-9l-6-7q-1-4 5-1"/></svg>多指揉捏</span>
          <span><svg viewBox="0 0 24 24"><path d="M9 3v6L3 19q-1 2 2 2h14q3 0 2-2L15 9V3M7 3h10M7 13q4-2 10 1"/></svg>自由调色</span>
          <span><svg viewBox="0 0 24 24"><path d="M3 17v-5a9 9 0 0118 0v5M3 14h4v6H5q-2 0-2-3M21 14h-4v6h2q2 0 2-3"/></svg>ASMR 拟音</span>
        </div>
        <button type="button" class="primary splash-cta">进入手作台 · 开始揉捏</button>
      </section>`;
    const start = this.root.querySelector('button')!;
    parent.append(this.root);
    start.focus({ preventScroll: true });
    start.addEventListener('click', async () => {
      onUserGesture();
      this.root.classList.add('leaving');
      this.root.inert = true;
      // Only the overlay fades. Reduced motion and cancelled fades can finish immediately.
      try {
        const animations = this.root.getAnimations?.() ?? [];
        await Promise.allSettled(animations.map(animation => animation.finished));
      } finally {
        this.root.remove();
        onEnter();
      }
    }, { once: true });
  }
}
