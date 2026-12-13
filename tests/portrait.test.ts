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
  drawImage.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function portraitStudio() {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { devicePixelRatio: 2 }));
  vi.stubGlobal('document', { createElement: () => new Canvas() });
  const host = { clientWidth: 390, clientHeight: 844, appendChild() {} };
  const g = new GameEngine({ sandboxMode: true });
  const r = new SquishyRenderer(host as unknown as HTMLElement, g);
  return { g, r, host };
}

it('locks both liquid levels until completion, toy replacement or exit, and drives the coat and seal shaders', () => {
  const { g, r } = portraitStudio();
  const shader = (order: number) => {
    const mesh = r.scene.getObjectByProperty('renderOrder', order) as T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>;
    const params = { ...T.ShaderLib.physical, uniforms: {} as Record<string, T.IUniform> };
    mesh.material.onBeforeCompile(params as T.WebGLProgramParametersWithUniforms, r.renderer);
    return params.uniforms;
  };
  const levels: T.IUniform<number>[] = [];
  r.scene.traverse(o => {
    if (o instanceof T.Mesh && o.material.userData.studio) levels.push(o.material.userData.studio.uPourProgress);
  });
  const read = () => levels.map(u => u.value);
  g.enterCraftMode();
  g.setCraftStep('color');
  g.beginCraftPour();
  expect(read()).toEqual([.04, .04]);
  g.stepFixed(.28);
  g.endCraftPour();
  g.updateRecipe({ paletteId: 'matcha_cream' });
  r.render(.4);
  expect(read()).toEqual([g.workshop.pourProgress, g.workshop.pourProgress]);
  g.beginCraftPour();
  g.stepFixed(1);
  expect(read()).toEqual([1, 1]);
  g.beginCraftPour();
  g.selectToy('galaxy_slime');
  expect(read()).toEqual([1, 1]);
  g.beginCraftPour();
  r.render(.2);
  expect(read()).toEqual([.04, .04]);
  g.exitCraftMode();
  expect(read()).toEqual([1, 1]);
  g.selectToy('taba_paw');
  g.updateRecipe({ shellEnabled: true, bagEnabled: true });
  const glaze = shader(3), bag = shader(5);
  expect(glaze.uFrostRim.value).toBe(0);
  r.render(.1);
  expect(glaze.uCoatProgress.value).toBeGreaterThan(0);
  g.triggerFreezeSpray();
  expect([glaze.uFrostRim.value, glaze.uCoatProgress.value]).toEqual([1, 0]);
  g.setCraftBagSeal(.5);
  expect([bag.uSealSweep.value, bag.uSealGlow.value]).toEqual([.5, 1]);
  g.enterCraftMode();
  expect([bag.uSealSweep.value, bag.uSealGlow.value]).toEqual([1, 0]);
  r.dispose();
});

it('tracks a real hover hit and omits the prop from successful and failed thumbnails', () => {
  const { g, r } = portraitStudio();
  g.setTool('stamp');
  g.setStampPattern('heart');
  const stamp = r.scene.getObjectByName('stamp')!, prop = stamp.parent!;
  const cap = stamp.getObjectByName('cap') as T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>;
  expect(cap.material.color.getHexString()).toBe('ff8fab');
  r.renderer.domElement.dispatchEvent(Object.assign(new Event('pointermove'), {
    pointerId: 1, pointerType: 'mouse', clientX: 195, clientY: 346,
  }));
  r.render(1 / 60);
  expect(prop.visible && stamp.visible).toBe(true);
  for (const fail of [false, true]) {
    let visibleDuringCapture: boolean | undefined;
    drawImage.mockImplementationOnce(() => {
      visibleDuringCapture = prop.visible;
      if (fail) throw Error('simulated canvas failure');
    });
    const preview = r.captureThumbnail();
    expect(preview === null).toBe(fail);
    expect(visibleDuringCapture).toBe(false);
    expect(prop.visible).toBe(true);
  }
  r.renderer.domElement.dispatchEvent(new Event('pointerleave'));
  r.render(1 / 60);
  expect(prop.visible).toBe(false);
  r.captureThumbnail();
  expect(prop.visible).toBe(false);
  r.dispose();
  expect(r.scene.children).toHaveLength(0);
});

it('renders full-size PNGs with the thumbnail framing and restores small screens even on failure', () => {
  const { r } = portraitStudio();
  r.renderer.setPixelRatio(1);
  r.renderer.setSize(390, 844);
  const ring = r.scene.children.find(o => o.renderOrder === 12)!;
  ring.visible = true;
  expect(r.captureThumbnail()).toMatch(/^data:image\/jpeg/);
  const framing = captures[0];
  for (const size of [640, 960]) {
    const draw = vi.fn(() => ring.visible);
    drawImage.mockImplementationOnce(draw);
    expect(r.captureStudioPhoto(size === 640 ? undefined : size)).toMatch(/^data:image\/png/);
    expect(draw.mock.results[0].value).toBe(false);
    expect(drawImage.mock.lastCall!.slice(1)).toEqual([0, 0, size, size, 0, 0, size, size]);
    expect(captures.at(-1)!.projectionMatrix.equals(framing.projectionMatrix)).toBe(true);
    expect(captures.at(-1)!.matrixWorld.equals(framing.matrixWorld)).toBe(true);
  }
  drawImage.mockImplementationOnce(() => { throw Error('canvas failed'); });
  expect(r.captureStudioPhoto()).toBeNull();
  expect(ring.visible).toBe(true);
  expect(r.renderer.domElement).toMatchObject({ width: 390, height: 844 });
  expect(r.renderer.getViewport(new T.Vector4()).toArray()).toEqual([0, 0, 390, 844]);
  r.dispose();
});

it('centers the studio in Zen, then restores the dock offset for all nine toys', () => {
  const { g, r, host } = portraitStudio();
  const film = (r.scene.children.find(o => o.renderOrder === 5) as T.Mesh).geometry.attributes.position;
  const p = new T.Vector3();
  for (const toy of TOY_CATALOG) {
    g.selectToy(toy.id);
    g.updateRecipe({ bagEnabled: true, shellEnabled: true, addin: 'dried_petals' });
    r.render(1 / 60);
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      host.clientWidth = w;
      host.clientHeight = h;
      r.resize(true);
      const focus = new T.Vector3(0, g.isSlimeFluidMode() ? .41 : toy.bounds.y * .86, 0);
      expect(focus.clone().project(r.camera).y).toBeCloseTo(0, 6);
      expect(r.camera.aspect).toBeCloseTo(w / h);
      let extent = 0;
      for (let i = 0; i < film.count; i++) {
        p.fromBufferAttribute(film, i).project(r.camera);
        extent = Math.max(extent, Math.abs(p.x), Math.abs(p.y));
      }
      expect(extent, toy.id + ' ' + w).toBeLessThan(1);
      r.resize(false);
      expect(focus.project(r.camera).y).toBeGreaterThan(.08);
    }
  }
  r.dispose();
});

it('uses a separate bunny decal, lets photos replace it and releases all three maps', () => {
  const { g, r } = portraitStudio();
  const decal = () => (r.scene.children.find(o => o instanceof T.Mesh && o.geometry.attributes.aDetail) as
    T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>).material.map!;
  g.selectToy('cloud_bear');
  const bear = decal();
  g.selectToy('jelly_bunny');
  const bunny = decal();
  expect(bunny).toBeInstanceOf(T.CanvasTexture);
  expect(bunny).not.toBe(bear);
  const disposed = vi.fn();
  const photo = new T.Texture(document.createElement('canvas'));
  photo.image.width = photo.image.height = 256;
  for (const map of [bear, bunny, photo]) map.addEventListener('dispose', disposed);
  vi.spyOn(T.TextureLoader.prototype, 'load').mockImplementation((_url, done) => {
    done?.(photo);
    return photo;
  });
  r.setCustomPhoto('data:image/png;base64,AA==');
  expect(decal()).toBe(photo);
  r.setCustomPhoto(null);
  expect(decal()).toBe(bunny);
  g.selectToy('butter_toast');
  expect(decal()).toBeNull();
  r.dispose();
  expect(disposed).toHaveBeenCalledTimes(3);
});

it('keeps packaging in portrait and showcase framing across profiles, coatings and toy switches', () => {
  const { g, r } = portraitStudio();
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
  expect(captures).toHaveLength(TOY_CATALOG.length * VISUAL_PROFILE_LIST.length);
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
