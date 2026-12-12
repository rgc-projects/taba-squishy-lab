import * as T from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import { SHELL_STYLES, TOY_CATALOG } from '../src/core/data/toys';
import { VISUAL_PROFILE_LIST } from '../src/render/profiles/VisualProfileRegistry';
import { SquishyRenderer } from '../src/render/SquishyRenderer';

// Exercise the real scene, material hooks, raycaster, camera matrices and crop
// code. Substitute only GPU submission, environment baking and the DOM.
const captures: T.PerspectiveCamera[] = [];
const drawImage = vi.fn();
class Canvas extends EventTarget {
  style = {};
  width = 0;
  height = 0;
  getContext() {
    return new Proxy({ drawImage, getImageData: () => ({ data: [] }),
      createRadialGradient: () => ({ addColorStop() {} }) },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) });
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: 390, height: 844 }; }
  setPointerCapture() {}
  hasPointerCapture() { return false; }
  toDataURL(type: string) { return 'data:' + type + ';base64,AA=='; }
  remove() {}
}

vi.mock('three', async importOriginal => {
  const three = await importOriginal<typeof import('three')>();
  return { ...three,
    PMREMGenerator: class {
      fromScene() { return new three.WebGLRenderTarget(1, 1); }
      dispose() {}
    },
    WebGLRenderer: class {
      domElement = new Canvas();
      shadowMap = {};
      viewport = new three.Vector4();
      ratio = 1;
      setSize(w: number, h: number) {
        this.domElement.width = this.ratio * w;
        this.domElement.height = this.ratio * h;
        this.viewport.set(0, 0, w, h);
      }
      setPixelRatio(r: number) { this.ratio = r; }
      setViewport(v: number | T.Vector4, y: number, w: number, h: number) {
        if (typeof v !== 'number') this.viewport.copy(v);
        else this.viewport.set(v, y, w, h);
      }
      getViewport(v: T.Vector4) { return v.copy(this.viewport); }
      render(scene: T.Scene, camera: T.PerspectiveCamera) {
        scene.updateMatrixWorld();
        camera.updateMatrixWorld();
        if (this.viewport.z === this.viewport.w) captures.push(camera);
      }
      dispose() {}
    },
  };
});

afterEach(() => {
  captures.length = 0;
  vi.unstubAllGlobals();
});

it('keeps packaging in portrait and showcase framing across profiles, coatings and toy switches', () => {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { devicePixelRatio: 2 }));
  vi.stubGlobal('document', { createElement: () => new Canvas() });
  const host = { clientWidth: 390, clientHeight: 844, appendChild() {} };
  const g = new GameEngine({ sandboxMode: true });
  const r = new SquishyRenderer(host as unknown as HTMLElement, g);
  const film = r.scene.children.find(o => o.renderOrder === 5) as T.Mesh;
  const projected = (camera: T.Camera) => {
    const p = film.geometry.attributes.position, v = new T.Vector3();
    let max = 0;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).project(camera);
      max = Math.max(max, Math.abs(v.x), Math.abs(v.y));
    }
    return max;
  };
  for (const profile of VISUAL_PROFILE_LIST) {
    g.updateSettings({ visualProfile: profile.id, highQuality: !profile.darkUi });
    expect(r.renderer.toneMappingExposure).toBe(profile.exposure);
    for (const toy of TOY_CATALOG) {
      g.selectToy(toy.id);
      g.enterCraftMode();
      g.setCraftStep('package');
      for (const style of SHELL_STYLES) {
        g.updateRecipe({ shellEnabled: true, bagEnabled: true, shellStyle: style.id });
        g.shell.plates[0].stage = 'cracked';
        r.render(1/60);
        const shell = r.scene.getObjectByProperty('renderOrder', 3) as T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>;
        const shader = { ...T.ShaderLib.physical, uniforms: {} as Record<string, T.IUniform> };
        shell.material.onBeforeCompile(shader as T.WebGLProgramParametersWithUniforms, r.renderer);
        const u = shader.uniforms;
        expect(u.uStress.value[0]).toBe(1);
        expect(u.uCreviceColor.value.getHexString()).toBe(style.creviceColor.slice(1));
        expect(shell.geometry.drawRange.count).toBeGreaterThan(0);
        expect(film.visible).toBe(true);
        expect(film.renderOrder).toBeGreaterThan(shell.renderOrder);
        expect(projected(r.camera), toy.id).toBeLessThan(1);
      }
      const preview = r.captureThumbnail();
      expect(preview).toMatch(/^data:image\/jpeg/);
      expect(projected(captures.at(-1)!)).toBeLessThan(.96);
      expect(r.renderer.getViewport(new T.Vector4()).toArray()).toEqual([0, 0, 390, 844]);
      expect(g.completeCraftToShowcase('QA', preview)?.thumbnailDataUrl).toBe(preview);
    }
  }
  expect(captures).toHaveLength(18);
  g.selectToy('taba_paw');
  g.setTool('pinch');
  const pointer = (type: string, pointerId: number, clientX: number) =>
    r.renderer.domElement.dispatchEvent(Object.assign(new Event(type), {
      pointerId, pointerType: 'touch', clientX, clientY: 346, pressure: .7,
    }));
  pointer('pointerdown', 1, 154);
  pointer('pointerdown', 101, 215);
  expect(g.getActiveFingers()).toHaveLength(4);
  pointer('pointermove', 101, 232);
  r.sampleInput(1/60);
  g.stepFixed();
  expect(g.telemetry.fingerSpeed).toBeGreaterThan(0);
  pointer('pointerup', 1, 154);
  expect(g.getActiveFingers()).toHaveLength(2);
  g.selectToy('cloud_bear');
  expect(g.getActiveFingers()).toHaveLength(0);
  expect(drawImage.mock.calls[0].slice(1)).toEqual([0, 908, 780, 780, 0, 0, 240, 240]);
  r.dispose();
  expect(r.scene.children).toHaveLength(0);
}, 20000);
