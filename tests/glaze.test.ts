import * as T from 'three';
import { describe, expect, it } from 'vitest';
import { SHELL_BY_ID, SHELL_STYLES, TOY_CATALOG } from '../src/core/data/toys';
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
    const center = { x: 0, y: toy.bounds.y + .03, z: 0 };
    const layer = new CrispyGlazeLayer(data, game.shell, center.y, SHELL_BY_ID[toy.defaultShellStyle]);
    const [surface, pieces] = layer.group.children;
    if (!(surface instanceof T.Mesh) || !(pieces instanceof T.InstancedMesh)) throw Error('Missing shell meshes');
    const geometry: T.BufferGeometry = surface.geometry;
    const visibleIndices = () => geometry.index!.array.subarray(0, geometry.drawRange.count);
    const isWall = (i: number) => geometry.attributes.aLayer.getZ(i) === 1;
    const shader = { ...T.ShaderLib.physical, uniforms: {} as Record<string, T.IUniform> };
    surface.material.onBeforeCompile(shader);
    expect(shader.vertexShader).toContain('uThickness * aLayer.y');
    expect(shader.fragmentShader).toContain('uCrackColor *');
    for (const style of SHELL_STYLES) {
      game.updateRecipe({ shellEnabled: true, shellStyle: style.id });
      layer.setStyle(style);
      layer.update(game.sculpt);
      expect(geometry.drawRange.count).toBe(data.indices.length);
      expect(visibleIndices().some(isWall)).toBe(false);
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
      expect(u.uThickness.value).toBe(style.thickness);
      expect(u.uRimColor.value.getHexString()).toBe(style.rimColor.slice(1));
      expect(u.uCrackColor.value.getHexString()).toBe(style.crackColor.slice(1));
      expect(u.uHasFlecks.value).toBe(Number(!!style.fleckColor));
      const press = () => game.shell.applyPressure({ ...center, y: center.y + 1 }, center, 1, .07, game.bus);
      press();
      layer.update(game.sculpt);
      expect(u.uStress.value[0]).toBe(1);
      expect(pieces.count).toBe(0);
      press();
      layer.update(game.sculpt);
      expect(pieces.count).toBe(6);
      expect(visibleIndices().some(isWall)).toBe(true);
      expect(visibleIndices().some(i => geometry.attributes.aLayer.getX(i) === 0)).toBe(false);
      game.shell.shatterAll(center, game.bus);
      layer.update(game.sculpt);
      expect(geometry.drawRange.count).toBe(0);
      expect(pieces.count).toBe(96);
    }
    layer.dispose();
    data.geometry.dispose();
  });
});
