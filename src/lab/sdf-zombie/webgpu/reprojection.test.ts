import * as THREE from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameContext } from './game-context';
import { installReprojection } from './game-reprojection';

// @ts-expect-error Three doesn't publish typings for its internal WGSL parser.
import WGSLNodeFunction from 'three/src/renderers/webgpu/nodes/WGSLNodeFunction.js';
import { canReproject, displayRate } from './reprojection';
import { LATE_UV_WGSL } from './reprojection.wgsl';

describe('live camera reprojection', () => {
  it('leaves other frame caps and rendering modes alone by default', () => {
    for (const search of ['', '?accumadaptive=1', '?reproject=1', '?reproject=60fps']) {
      expect(displayRate(search)).toBe(0);
    }
    expect(displayRate('?reproject=60&accum=1')).toBe(60);
    expect(displayRate('?reproject=30')).toBe(30);
  });

  it.each([30, 60])('accepts one normal interval at %i Hz and rejects discontinuities', rate => {
    const dt = 1000 / rate;
    expect(canReproject(rate, dt, 0.06, 0.03, false)).toBe(true);
    expect(canReproject(rate, dt, 0.06, 0.03, true)).toBe(false);
    expect(canReproject(rate, dt, 0.16, 0, false)).toBe(false);
    expect(canReproject(rate, dt, 0, 1, false)).toBe(false);
    expect(canReproject(rate, dt*2, 0, 0, false)).toBe(false);
    expect(canReproject(rate, -1, 0, 0, false)).toBe(false);
  });

  it('exposes the blit node inputs to Three', () => {
    expect(new WGSLNodeFunction(LATE_UV_WGSL).inputs.map((i: { name: string }) => i.name))
      .toEqual(['coord', 'clipMap', 'lens', 'depth', 'curve', 'guard']);
  });
});

function fixture(search: string) {
  vi.stubGlobal('location', {search});
  const camera = new THREE.PerspectiveCamera(70, 4/3, 0.05, 100);
  const calls: string[] = [];
  let tick: (draw: () => void, now: number) => void = () => {};
  let valid = true;
  const map = new THREE.Matrix4();
  const handle = {
    camera, renderer: {backend:{}},
    setFrameCap: (rate: number) => calls.push('cap'+rate),
    setLivePresenter: (fn: typeof tick) => { tick = fn; },
  };
  const postAa = {
    presentRotation(m: THREE.Matrix4) {
      if (!valid) return false;
      map.copy(m);
      calls.push('blit');
      return true;
    },
  };
  installReprojection({boot:{handle},render:{postAa}} as unknown as GameContext);
  return {camera, calls, map, invalidate:()=>{valid=false;}, frame:(t:number)=>tick(()=>calls.push('draw'),t)};
}

describe('live presenter', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('maps a ray into the previous frustum without translating it or compounding generated frames', () => {
    const {frame, camera, map, calls} = fixture('?reproject=60');
    frame(0);
    camera.position.x += 0.04;
    camera.rotation.set(0.03,0.05,0);
    frame(17);
    const ndc = new THREE.Vector3(0.3,-0.1,1);
    const predicted = ndc.clone().applyMatrix4(map);
    const actual = ndc.clone().applyMatrix4(camera.projectionMatrixInverse)
      .applyQuaternion(camera.quaternion).applyMatrix4(camera.projectionMatrix);
    expect(predicted.distanceTo(actual)).toBeLessThan(1e-6);
    frame(34);
    expect(calls).toEqual(['cap60','draw','blit','draw']);
  });

  it('draws on a cut, missing source and resume', () => {
    const {frame, camera, calls, invalidate} = fixture('?reproject=30');
    frame(0);
    camera.position.z += 2;
    frame(33);
    frame(500);
    invalidate();
    frame(533);
    expect(calls).toEqual(['cap30','draw','draw','draw','draw']);
  });

  it('leaves the live presenter uninstalled by default', () => {
    const { frame, calls } = fixture('?accumadaptive=1');
    frame(1);
    expect(calls).toEqual([]);
  });
});
