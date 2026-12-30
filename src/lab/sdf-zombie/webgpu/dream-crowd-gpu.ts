// src/lab/sdf-zombie/webgpu/dream-crowd-gpu.ts
//
// Draw all saved skins in one pass with resident color layers and a shared depth/tag buffer.

import type {} from 'webgpu';
import { Matrix4, type PerspectiveCamera, type RenderTarget, type Texture, type WebGPURenderer } from 'three/webgpu';
import { crowdLayout, crowdPixels } from './dream-crowd';
import { FACE_LEVELS, faceLevels, FACE_SIZE } from './dream-face';
import { type Backend, type DreamLighting, dreamComposite, makeDreamWarp, packDreamLight } from './dream-gpu';
import { soldierBodyMouth } from './dream-soldier';
import type { DreamLook } from './dream-looks';
import { FRAME_FLOATS, packMotion, type DreamActor } from './dream-motion';
import { dreamCapture, dreamWarp } from './dream.wgsl';

export function createCrowdGpu(renderer: WebGPURenderer, looks: DreamLook[], viewsForSkin: ImageBitmap[] = []) {
  const backend = renderer.backend as unknown as Backend;
  const { device } = backend;
  const { width, height, pixels, cameras, layers } = crowdLayout(looks);
  const captured = layers.map(l => l.actor);
  const color = device.createTexture({
    size: [width, height, looks.length + viewsForSkin.length], format: 'rgba8unorm-srgb',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST |
      (viewsForSkin.length ? GPUTextureUsage.RENDER_ATTACHMENT : 0),
  });
  // Auxiliary paint lives after the actor layers. It never participates
  // in ID assignment or allocates additional capture and depth buffers.
  viewsForSkin.forEach((image, index) => device.queue.copyExternalImageToTexture(
    { source: image }, { texture: color, origin: [0, 0, looks.length + index] }, [image.width, image.height]));
  const source = device.createBuffer({ size: pixels * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const views = device.createBuffer({ size: cameras.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(views, 0, cameras);
  looks.forEach((look, i) => {
    const data = crowdPixels(look);
    const actor = captured[i]!;
    actor.eyeRect = data.eyeRect;
    if (actor.soldier && actor.eyeRect && !look.faceDetail) {
      actor.mouth = soldierBodyMouth(actor.eyeRect, new Uint8Array(data.rgba.buffer), data.width, data.height);
    }
    device.queue.writeTexture({ texture: color, origin: [0, 0, i] }, data.rgba,
      { bytesPerRow: data.width * 4 }, [data.width, data.height]);
    device.queue.writeBuffer(source, layers[i]!.start * 8, data.depth);
  });
  // A missing crop has a zero extent. Reuse the body array for that binding
  // if no one in this group has a detailed face.
  const faces = looks.some(l => l.faceDetail) ? device.createTexture({
    mipLevelCount: FACE_LEVELS, size: [FACE_SIZE, FACE_SIZE, looks.length], format: 'rgba8unorm-srgb',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  }) : color;
  looks.forEach(({ faceDetail }, i) => {
    if (!faceDetail) return;
    for (const { level, size, pixels } of faceLevels(faceDetail.pixels)) {
      device.queue.writeTexture({ texture: faces, mipLevel: level, origin: [0, 0, i] },
        pixels, { bytesPerRow: size*4 }, [size, size]);
    }
  });
  const faceView = faces.createView({ dimension: '2d-array' });
  const painted = color.createView({ dimension: '2d-array' });
  const shader = device.createShaderModule({ code: dreamWarp(width, height, true, true) });
  const lit = makeDreamWarp(device, shader, 'litWarp');
  const sprite = makeDreamWarp(device, shader, 'spriteWarp');
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' });
  const values = new Float32Array(FRAME_FLOATS);
  const frame = device.createBuffer({ size: values.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const inverse = new Matrix4();
  const composite = dreamComposite(device, shader);
  function bindings(target: RenderTarget, camera: PerspectiveCamera, march: Texture, actors: DreamActor[], lighting?: DreamLighting, amount = 1) {
    const output = backend.get(target.texture).texture;
    const depth = target.depthTexture && backend.get(target.depthTexture).texture;
    const flesh = backend.get(march).texture;
    if (!actors.length || !depth || !flesh || output?.format !== 'rgba16float') return;
    inverse.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert().toArray(values);
    values[32] = amount;
    values[34] = camera.projectionMatrix.elements[10];
    values[35] = camera.projectionMatrix.elements[14];
    packMotion(values, actors, captured, true);
    if (lighting) packDreamLight(values, lighting);
    device.queue.writeBuffer(frame, 0, values);
    const entries: GPUBindGroupEntry[] = [
      { binding: 13, resource: faceView },
      { binding: 0, resource: depth.createView() }, { binding: 3, resource: { buffer: frame } },
      { binding: 4, resource: sampler }, { binding: 5, resource: flesh.createView() },
      { binding: 6, resource: painted }, { binding: 7, resource: { buffer: source } },
      { binding: 8, resource: { buffer: frame } }, { binding: 12, resource: { buffer: views } },
    ];
    return { output, entries, depth, flesh };
  }

  // Reuse the exact playback projection to condition a new camera. A separate
  // dispatch reads the unpainted frame before any preview draws into it.
  let capture: GPUComputePipeline | undefined;
  async function seed(target: RenderTarget, camera: PerspectiveCamera, march: Texture, actor: DreamActor, w: number, h: number) {
    const resources = bindings(target, camera, march, [actor]);
    if (!resources) throw Error('Missing studio frame');
    capture ??= device.createComputePipeline({
      layout: 'auto', compute: { module: device.createShaderModule({ code: dreamCapture(width, height, true) }), entryPoint: 'capture' },
    });
    const size = w * h * 8;
    const pixels = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const staging = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(capture);
      pass.setBindGroup(0, device.createBindGroup({ layout: capture.getBindGroupLayout(0), entries: [
        ...resources.entries, { binding: 1, resource: resources.output.createView() },
        { binding: 2, resource: { buffer: pixels } },
      ] }));
      pass.dispatchWorkgroups(w / 8, h / 8);
      pass.end();
      encoder.copyBufferToBuffer(pixels, 0, staging, 0, size);
      device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      return staging.getMappedRange().slice(0);
    } finally {
      staging.destroy();
      pixels.destroy();
    }
  }
  function draw(target: RenderTarget, camera: PerspectiveCamera, march: Texture, actors: DreamActor[], lighting?: DreamLighting, amount = 1) {
    const resources = bindings(target, camera, march, actors, lighting, amount);
    if (!resources) return;
    const { entries, output, depth, flesh } = resources;
    const encoder = device.createCommandEncoder();
    const pipeline = lighting ? lit : sprite;
    if (lighting) entries.push({ binding: 9, resource: composite.copy(encoder, output) });
    const pass = encoder.beginRenderPass({
      label: 'Dream crowd', colorAttachments: [{ view: output.createView(), loadOp: 'load', storeOp: 'store' }],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }));
    pass.draw(3);
    pass.end();
    if (actors.some(a => a.soldier)) composite.smoothEdges(encoder, output, depth, flesh);
    device.queue.submit([encoder.finish()]);
  }
  function dispose() {
    if (faces !== color) faces.destroy();
    color.destroy();
    source.destroy();
    views.destroy();
    frame.destroy();
    composite.dispose();
  }
  return Object.assign(draw, { seed, dispose });
}
