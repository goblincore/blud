// @vitest-environment happy-dom
// The old camera's shaders parse the way three binds them, and its stage sits between FXAA and the tape.
import { describe, expect, it } from 'vitest';
// @ts-expect-error: no types for three/src/* (see march.wgsl.test.ts).
import WGSLNodeFunction from 'three/src/renderers/webgpu/nodes/WGSLNodeFunction.js';
import * as THREE from 'three/webgpu';
import * as shaders from './post-camera.wgsl';
import cameraSrc from './post-processing/camera?raw';
import { createPostAa } from './post-aa';

describe('post-camera WGSL', () => {
  it('each call site names exactly the parameters its shader declares', () => {
    for (const [name, source] of Object.entries(shaders)) {
      const declared = new WGSLNodeFunction(source).inputs.map((i: { name: string }) => i.name).sort();
      const call = cameraSrc.match(new RegExp(String.raw`wgslFn\(${name}\)\(\{([\s\S]*?)\}\)`));
      expect(call, name).not.toBeNull();
      expect([...call![1]!.matchAll(/(\w+):/g)].map(m => m[1]).sort(), name).toEqual(declared);
    }
  });
});

function stub() {
  const passes: string[] = [];
  const renderer = {
    domElement: { style: {} }, autoClear: true, setSize() {}, setRenderTarget() {},
    render(scene: THREE.Scene) { passes.push(((scene.children[0] as THREE.Mesh | undefined)?.material as THREE.Material)?.name ?? ''); },
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(960, 540),
  } as unknown as THREE.WebGPURenderer;
  const post = createPostAa(renderer);
  const frame = (at: number) => {
    post.setTimeFrozen(true, at);
    passes.length = 0;
    post.render(() => {});
    return passes.filter(Boolean);
  };
  frame(0);
  return { post, frame };
}

describe('the camera stage', () => {
  it('draws nothing while off, which is the default', () => {
    const { post, frame } = stub();
    post.setVhs('blud');
    expect(post.cameraLook).toBeNull();
    expect(frame(1)).toEqual(['post:fxaa', 'post:vhs-input', 'post:vhs', 'post:blit']);
    post.setCameraLook('tube');
    post.setCameraLook(null);
    expect(frame(1.02)).toEqual(['post:fxaa', 'post:vhs-input', 'post:vhs', 'post:blit']);
  });
  it('takes the picture before the tape records it, and works without the tape', () => {
    const { post, frame } = stub();
    post.setVhs('blud');
    post.setCameraLook('broken');
    expect(frame(1)).toEqual(['post:fxaa', 'post:camera-fresh', 'post:camera-light', 'post:camera-column', 'post:camera-iris',
      'post:camera-plate', 'post:camera', 'post:vhs-input', 'post:vhs', 'post:blit']);
    // Without the tape the chain's own smear must stay out too: the camera has trails of its own.
    post.setVhs(null);
    expect(post.effectiveSmear).toBe(0);
    expect(frame(1.02).slice(-2)).toEqual(['post:camera', 'post:blit']);
    expect(post.blitSrcIsDisplay).toBe(true);
  });
  it('draws only what each artefact needs', () => {
    const { post, frame } = stub();
    post.setSmear(0);
    const drawn = (v: string) => { post.setCameraLook(v); return frame(1).filter(p => p.startsWith('post:camera-')).map(p => p.slice(12)); };
    expect(drawn('comb')).toEqual(['fresh']);
    expect(drawn('lag')).toEqual(['fresh', 'plate']);
    expect(drawn('bloom')).toEqual(['fresh', 'light']);
    expect(drawn('smear')).toEqual(['fresh', 'light', 'column']);
    expect(drawn('exposure')).toEqual(['fresh', 'light', 'column', 'iris']);
  });
});
