import * as T from 'three';
import { describe, expect, it } from 'vitest';
import { SHELL_BY_ID, SHELL_STYLES, TOY_CATALOG } from '../src/core/data/toys';
import { shellCenterY } from '../src/core/systems/ShellSystem';
import { GameEngine } from '../src/core/GameEngine';
import { CrispyGlazeLayer } from '../src/render/meshes/CrispyGlazeLayer';
import { createSculptedToy } from '../src/render/meshes/SculptedToyFactory';

describe('CrispyGlazeLayer', () => {
  const molds = TOY_CATALOG.filter(t => t.shape !== 'slime_pool');
  it.each(molds)('fits all coatings to $id and exposes cut faces only at broken edges', toy => {
    const game = new GameEngine({ sandboxMode: true });
    game.selectToy(toy.id);
    const data = createSculptedToy(toy);
    game.bindSculptMesh(data.restPositions, data.indices);
    const center = { x: 0, y: shellCenterY(toy.bounds.y), z: 0 };
    const layer = new CrispyGlazeLayer(data, game.shell, center.y, SHELL_BY_ID[toy.defaultShellStyle]);
    const [surface, pieces] = layer.group.children;
    if (!(surface instanceof T.Mesh) || !(pieces instanceof T.InstancedMesh)) throw Error('Missing shell meshes');
    const geometry: T.BufferGeometry = surface.geometry;
    const visibleIndices = () => geometry.index!.array.subarray(0, geometry.drawRange.count);
    const isWall = (i: number) => geometry.attributes.aLayer.getZ(i) === 1;
    const shader = { ...T.ShaderLib.physical, uniforms: {} as Record<string, T.IUniform> };
    surface.material.onBeforeCompile(shader);
    expect(shader.vertexShader).not.toContain('uThickness');
    expect(shader.fragmentShader).toContain('uCrackColor *');
    const { aLayer, aRest, position, normal } = geometry.attributes;
    const top = Array.from({ length: position.count }, (_, i) => i)
      .filter(i => !isWall(i) && aLayer.getX(i) === 0);
    const rest = (i: number) => new T.Vector3(aRest.getX(i), aRest.getY(i), aRest.getZ(i));
    const pivot = top.reduce((sum, i) => sum.add(rest(i)), new T.Vector3()).divideScalar(top.length);
    const depth = (i: number) => new T.Vector3().fromBufferAttribute(position, i).sub(rest(i))
      .dot(new T.Vector3().fromBufferAttribute(normal, i));
    const matrix = new T.Matrix4();
    const scale = () => {
      pieces.getMatrixAt(0, matrix);
      return matrix.getMaxScaleOnAxis();
    };
    expect(SHELL_STYLES).toHaveLength(6);
    for (const style of SHELL_STYLES) {
      game.updateRecipe({ shellEnabled: true, shellStyle: style.id });
      layer.setStyle(style);
      layer.update(game.sculpt);
      expect(geometry.drawRange.count).toBe(data.indices.length);
      expect(visibleIndices().some(isWall)).toBe(false);
      const sites = new Set<number>(), seams = new Set<number>();
      for (const i of visibleIndices()) {
        sites.add(aLayer.getX(i));
        if (aRest.getW(i) === 0) seams.add(aLayer.getX(i));
      }
      // Check every contour, including the ears, loaf shoulders and ganache,
      // against the coating thickness with the same floor used by the bag.
      expect(visibleIndices().every(i => {
        const x = aRest.getX(i) + normal.getX(i) * style.thickness;
        const y = Math.max(.025, aRest.getY(i) + normal.getY(i) * style.thickness);
        const z = aRest.getZ(i) + normal.getZ(i) * style.thickness;
        return Math.abs(position.getX(i) - x) < 1e-6 && Math.abs(position.getY(i) - y) < 1e-6
          && Math.abs(position.getZ(i) - z) < 1e-6;
      })).toBe(true);
      expect(sites.size).toBe(game.shell.plates.length);
      expect(seams).toEqual(sites);
      expect(pieces.count).toBe(0);
      for (const mat of [surface.material, pieces.material]) {
        expect(mat.color.getHexString()).toBe(style.color.slice(1));
        expect(mat).toMatchObject({
          transparent: style.translucent, opacity: style.translucent ? style.opacity : 1,
          depthWrite: !style.translucent, side: style.translucent ? T.FrontSide : T.DoubleSide,
          roughness: style.roughness, clearcoat: style.clearcoat, iridescence: style.iridescence,
        });
      }
      const u = shader.uniforms;
      expect(layer.coatingPositions).toBe(position.array);
      expect(u.uRimColor.value.getHexString()).toBe(style.rimColor.slice(1));
      expect(u.uCrackColor.value.getHexString()).toBe(style.crackColor.slice(1));
      expect(u.uCreviceColor.value.getHexString()).toBe(style.creviceColor.slice(1));
      expect(u.uHasFlecks.value).toBe(Number(!!style.fleckColor));
      const press = (frames: number) => {
        for (let i = 0; i < frames; i++) {
          game.shell.stepShards(1 / 60);
          game.shell.applyPressure({ ...center, y: center.y + 1 }, center, .9, 0, 1 / 60, game.bus);
        }
        layer.update(game.sculpt);
      };
      const plate = game.shell.plates[0];
      const f = style.audioKind === 'icing' ? 1.12 : style.audioKind === 'sugar' ? .88 : 1;
      const frames = (n: number) => Math.ceil(n / f);
      press(frames(16));
      expect(plate.stage).toBe('cracked');
      expect(u.uStress.value[0]).toBe(1);
      expect(top.every(i => Math.abs(depth(i) - style.thickness) < 1e-5)).toBe(true);
      expect(visibleIndices().some(isWall)).toBe(false);
      expect(pieces.count).toBe(0);
      press(frames(16));
      expect(plate.stage).toBe('buckled');
      expect(plate.sink).toBeGreaterThan(0);
      expect(u.uSink.value[0]).toBeCloseTo(plate.sink);
      expect(pieces.count).toBeGreaterThanOrEqual(1);
      expect(visibleIndices().some(isWall)).toBe(true);
      const offsets = top.map(depth);
      expect(Math.max(...offsets) - Math.min(...offsets)).toBeGreaterThan(.001);
      expect(top.every((i, k) => {
        const { x, z } = rest(i).sub(pivot);
        const tilt = T.MathUtils.clamp((x * plate.tiltX + z * plate.tiltZ) * .032, -.018, .018);
        return Math.abs(offsets[k] - style.thickness - (tilt - .03) * plate.sink) < 1e-5;
      })).toBe(true);
      press(frames(18));
      expect(plate.stage).toBe('shattered');
      expect(pieces.count).toBeGreaterThanOrEqual(7);
      expect(visibleIndices().some(isWall)).toBe(true);
      expect(visibleIndices().some(i => aLayer.getX(i) === 0)).toBe(true);
      press(14);
      expect(visibleIndices().some(i => aLayer.getX(i) === 0)).toBe(false);
      game.shell.shatterAll(center, game.bus);
      layer.update(game.sculpt);
      expect(geometry.drawRange.count).toBe(0);
      expect(pieces.count).toBe(game.shell.getActiveShardCount());
      expect(pieces.count).toBeGreaterThanOrEqual(game.shell.plates.length * 6);
      const shard = game.shell.shards[0], full = scale();
      shard.life = shard.maxLife - .85;
      layer.update(game.sculpt);
      expect(scale()).toBeCloseTo(full, 6);
      shard.life = shard.maxLife - .35;
      layer.update(game.sculpt);
      expect(scale()).toBeCloseTo(full / 2, 6);
    }
    layer.dispose();
    data.geometry.dispose();
  });
});
