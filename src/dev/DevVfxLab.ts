import type { GameEngine } from '../core/GameEngine';
import type { VisualProfileId } from '../core/types';
import type { SquishyRenderer } from '../render/SquishyRenderer';

export function mountDevVfxLab(ctx: { engine: GameEngine; renderer: SquishyRenderer }): void {
  const { engine, renderer } = ctx;

  const fab = document.createElement('button');
  fab.type = 'button';
  fab.textContent = '🧪 物理特效实验室 (F9)';
  Object.assign(fab.style, {
    position: 'fixed',
    right: '14px',
    top: '62px',
    zIndex: '95',
    padding: '6px 12px',
    borderRadius: '999px',
    fontSize: '11px',
    fontWeight: '700',
    background: 'rgba(26, 22, 38, 0.85)',
    color: '#7bf0ff',
    border: '1px solid rgba(123, 240, 255, 0.45)',
    backdropFilter: 'blur(8px)',
  });

  const panel = document.createElement('div');
  Object.assign(panel.style, {
    position: 'fixed',
    right: '14px',
    top: '96px',
    width: '286px',
    maxHeight: '72dvh',
    overflowY: 'auto',
    zIndex: '96',
    padding: '12px',
    borderRadius: '16px',
    background: 'rgba(20, 18, 32, 0.92)',
    color: '#eef4ff',
    border: '1px solid rgba(123, 240, 255, 0.35)',
    boxShadow: '0 18px 42px rgba(0,0,0,0.42)',
    fontSize: '12px',
    display: 'none',
    flexDirection: 'column',
    gap: '10px',
  });

  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <strong style="color:#7bf0ff;">🧪 DevVfxLab · XPBD 实机调试</strong>
      <button type="button" data-dev="close" style="color:#aaa;font-size:14px;">✕</button>
    </div>
    <div data-dev="telemetry" style="font-family:monospace;font-size:11px;line-height:1.5;background:rgba(255,255,255,0.06);padding:8px;border-radius:10px;"></div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;">
      <button type="button" data-speed="1" class="dev-b">1.0×</button>
      <button type="button" data-speed="0.35" class="dev-b">0.35×</button>
      <button type="button" data-speed="0.15" class="dev-b">0.15×</button>
      <button type="button" data-dev="pause" class="dev-b">⏸ 暂停</button>
      <button type="button" data-dev="step" class="dev-b">⏭ +1帧</button>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;">
      <button type="button" data-dev="cage" class="dev-b">粒子笼显示</button>
      <button type="button" data-dev="heat" class="dev-b">应力热力图</button>
      <button type="button" data-dev="poke" class="dev-b">中庭猛戳</button>
      <button type="button" data-dev="shatter" class="dev-b">一键全破壳</button>
      <button type="button" data-dev="recoat" class="dev-b">重裹脆壳</button>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;">
      <button type="button" data-prof="cream_studio" class="dev-b">奶油棚</button>
      <button type="button" data-prof="sakura_candy" class="dev-b">樱花棚</button>
      <button type="button" data-prof="midnight_cozy" class="dev-b">深夜棚</button>
    </div>
  `;

  panel.querySelectorAll<HTMLButtonElement>('.dev-b').forEach((b) => {
    Object.assign(b.style, {
      padding: '5px 9px',
      borderRadius: '8px',
      fontSize: '11px',
      fontWeight: '600',
      background: 'rgba(123, 240, 255, 0.14)',
      color: '#e6faff',
      border: '1px solid rgba(123, 240, 255, 0.25)',
    });
  });

  document.body.appendChild(fab);
  document.body.appendChild(panel);

  const positionFab = () => {
    const isNarrow = window.innerWidth <= 560 || window.innerHeight > window.innerWidth;
    fab.style.top = isNarrow ? '152px' : '62px';
    panel.style.top = isNarrow ? '186px' : '96px';
  };
  positionFab();
  window.addEventListener('resize', positionFab);

  const toggle = () => {
    panel.style.display = panel.style.display === 'none' ? 'flex' : 'none';
  };
  fab.addEventListener('click', toggle);
  panel.querySelector('[data-dev="close"]')!.addEventListener('click', toggle);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F9') {
      e.preventDefault();
      toggle();
    }
  });

  panel.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => {
    b.addEventListener('click', () => {
      engine.paused = false;
      engine.timeScale = parseFloat(b.dataset.speed || '1');
    });
  });

  panel.querySelector('[data-dev="pause"]')!.addEventListener('click', (e) => {
    engine.paused = !engine.paused;
    (e.currentTarget as HTMLButtonElement).textContent = engine.paused ? '▶ 继续' : '⏸ 暂停';
  });

  panel.querySelector('[data-dev="step"]')!.addEventListener('click', () => {
    engine.paused = true;
    engine.stepFixed(1 / 60);
  });

  panel.querySelector('[data-dev="cage"]')!.addEventListener('click', () => {
    renderer.debugWireframeEnabled = !renderer.debugWireframeEnabled;
  });

  panel.querySelector('[data-dev="heat"]')!.addEventListener('click', () => {
    renderer.debugStressHeatmap = !renderer.debugStressHeatmap;
    if (!renderer.debugStressHeatmap) renderer.rebuildToyMeshes();
  });

  panel.querySelector('[data-dev="poke"]')!.addEventListener('click', () => {
    engine.pokeCenter(0.55);
  });

  panel.querySelector('[data-dev="shatter"]')!.addEventListener('click', () => {
    if (!engine.diy.shellEnabled) engine.recoatShell();
    engine.shell.shatterAll({ x: 0, y: 0.9, z: 0 }, engine.bus);
  });

  panel.querySelector('[data-dev="recoat"]')!.addEventListener('click', () => {
    engine.recoatShell();
  });

  panel.querySelectorAll<HTMLButtonElement>('[data-prof]').forEach((b) => {
    b.addEventListener('click', () => {
      engine.updateSettings({ visualProfile: b.dataset.prof as VisualProfileId });
    });
  });

  const telemetryEl = panel.querySelector<HTMLElement>('[data-dev="telemetry"]')!;
  window.setInterval(() => {
    if (panel.style.display === 'none') return;
    const t = engine.telemetry;
    const modeLabel = engine.isSlimeFluidMode()
      ? `SlimeGrid: ${engine.slimeField.size}x${engine.slimeField.size}`
      : `SculptVerts: ${engine.sculpt.vertexCount}`;
    telemetryEl.innerHTML = [
      `FPS: ${renderer.currentFps} | Speed: ${engine.paused ? 'PAUSED' : `${engine.timeScale}x`}`,
      `Toy: ${engine.selectedToyId} | ${modeLabel}`,
      `Fingers: ${t.activeFingerCount} | Strain: ${t.strainEnergy.toFixed(3)}`,
      `Shell Shattered: ${Math.round(t.shatteredRatio * 100)}% | Shards: ${t.activeShards}`,
      `Bubbles Left: ${t.remainingBubbles}`,
    ].join('<br/>');
  }, 160);
}
