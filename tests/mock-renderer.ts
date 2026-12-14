import type * as T from 'three';
import { afterEach, vi } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import { SquishyRenderer } from '../src/render/SquishyRenderer';

// Exercise the real scene, material hooks, raycaster, camera matrices and crop
// code. Substitute only GPU submission, environment baking and the DOM.
export const captures: T.PerspectiveCamera[] = [];
export const cameraCreated = vi.fn();
export const drawImage = vi.fn();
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
  private captured = new Set<number>();
  setPointerCapture(id: number) { this.captured.add(id); }
  hasPointerCapture(id: number) { return this.captured.has(id); }
  releasePointerCapture(id: number) { this.captured.delete(id); }
  toDataURL(type: string) { return 'data:' + type + ';base64,AA=='; }
  remove() {}
}

vi.mock('three', async importOriginal => {
  const three = await importOriginal<typeof import('three')>();
  return { ...three,
    PerspectiveCamera: class extends three.PerspectiveCamera {
      constructor(...args: ConstructorParameters<typeof three.PerspectiveCamera>) {
        super(...args);
        cameraCreated(this.id);
      }
    },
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
      getPixelRatio() { return this.ratio; }
      getSize(v: T.Vector2) { return v.set(this.domElement.width / this.ratio, this.domElement.height / this.ratio); }
      setDrawingBufferSize(w: number, h: number, ratio: number) {
        this.setPixelRatio(ratio);
        this.setSize(w, h);
      }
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
  cameraCreated.mockClear();
  drawImage.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

export function portraitStudio() {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { devicePixelRatio: 2 }));
  vi.stubGlobal('document', { createElement: () => new Canvas() });
  const host = { clientWidth: 390, clientHeight: 844, appendChild() {} };
  const g = new GameEngine({ sandboxMode: true });
  const r = new SquishyRenderer(host as unknown as HTMLElement, g);
  return { g, r, host };
}
