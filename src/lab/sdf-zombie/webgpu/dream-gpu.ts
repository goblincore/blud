// src/lab/sdf-zombie/webgpu/dream-gpu.ts
//
// Keep capture and completed color/depth pairs separate while the local worker is drawing.

import type {} from 'webgpu';
import { Matrix4, type PerspectiveCamera, type RenderTarget, type Texture, type WebGPURenderer } from 'three/webgpu';
import { DREAM_CAPTURE, DREAM_WARP, DREAM_UPSCALE, DREAM_W as width, DREAM_H as height } from './dream.wgsl';

import { shiftRows, variationOffset } from './dream-state';
import { restoreLook, type DreamLook } from './dream-looks';
import { referencePose, type DreamReference } from './dream-reference';
import { FRAME_FLOATS, packMotion, type DreamActor } from './dream-motion';

type Backend = { device: GPUDevice; get(o: object): { texture?: GPUTexture } };
const bytes = width * height * 8;

export function createDreamGpu(renderer: WebGPURenderer, sharp = true, roomOnly = false, ready?: (ref: DreamReference) => void, look?: DreamLook) {
  const backend = renderer.backend as unknown as Backend;
  const device = backend.device;
  const capture = device.createComputePipeline({
    layout: 'auto', compute: { module: device.createShaderModule({ code: DREAM_CAPTURE }), entryPoint: 'capture' },
  });
  const shader = device.createShaderModule({ code: DREAM_WARP });
  const warp = device.createRenderPipeline({
    layout: 'auto', vertex: { module: shader, entryPoint: 'triangle' },
    fragment: { module: shader, entryPoint: roomOnly ? 'roomWarp' : 'warp', targets: [{
      format: 'rgba16float', writeMask: GPUColorWrite.RED | GPUColorWrite.GREEN | GPUColorWrite.BLUE,
      blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
        alpha: { srcFactor: 'zero', dstFactor: 'one' },
      },
    }] },
  });
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const upscale = sharp && !look ? device.createComputePipeline({
    layout: 'auto', compute: { module: device.createShaderModule({ code: DREAM_UPSCALE }), entryPoint: 'upscale' },
  }) : null;
  const raw = upscale ? device.createTexture({
    size: [width, height], format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  }) : null;
  const history = () => ({
    painted: device.createTexture({
      size: upscale ? [2 * width, 2 * height] : [width, height],
      format: 'rgba8unorm', viewFormats: ['rgba8unorm-srgb'],
      usage: GPUTextureUsage.TEXTURE_BINDING | (upscale ? GPUTextureUsage.STORAGE_BINDING : GPUTextureUsage.COPY_DST),
    }),
    saved: device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }),
    vp: new Matrix4(),
    actors: [] as DreamActor[],
  });
  const sampleView = (image: GPUTexture) => image.createView({
    format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING,
  });
  let latest = history(), older = history();
  if (look) {
    const { rgba, depth } = restoreLook(look);
    latest.actors = [look.actor];
    latest.vp.fromArray(look.vp);
    device.queue.writeBuffer(latest.saved, 0, depth);
    device.queue.writeTexture({ texture: latest.painted }, rgba, { bytesPerRow: width * 4 }, [width, height]);
  }
  const pending = device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const uniform = () => device.createBuffer({ size: FRAME_FLOATS * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.UNIFORM });
  const frame = uniform(), latestFrame = uniform();
  const values = new Float32Array(FRAME_FLOATS);
  const vp = new Matrix4(), transform = new Matrix4();

  function upload(buffer: GPUBuffer, actors: DreamActor[], reference: typeof latest, amount: number) {
    reference.vp.toArray(values, 16);
    packMotion(values, actors, reference.actors, !!look);
    values[32] = amount;
    device.queue.writeBuffer(buffer, 0, values);
  }

  function bind(pipeline: GPUComputePipeline | GPURenderPipeline, depth: GPUTexture, image: GPUTexture,
                pixels: GPUBuffer, flesh: GPUTexture, extra: GPUTextureView[] = []) {
    return device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [depth.createView(), pipeline === warp ? sampleView(image) : image.createView(), { buffer: pixels }, { buffer: frame }, sampler,
        flesh.createView(), sampleView(latest.painted), { buffer: latest.saved }, { buffer: latestFrame }, ...extra]
        .map((resource, binding) => ({ resource, binding })),
    });
  }

  async function request(color: GPUTexture, depth: GPUTexture, flesh: GPUTexture, current: Matrix4, actors: DreamActor[], feedback: number, camera: PerspectiveCamera, variation: number) {
    const pose = ready ? referencePose(camera) : "";
    const cameraAtCapture = current.clone();
    upload(latestFrame, actors, latest, feedback);
    packMotion(values, actors, actors, true);
    device.queue.writeBuffer(frame, 0, values);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(capture);
    pass.setBindGroup(0, bind(capture, depth, color, pending, flesh));
    pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
    pass.end();
    encoder.copyBufferToBuffer(pending, 0, read, 0, bytes);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const body = read.getMappedRange().slice(0);
    read.unmap();
    const offset = variationOffset(variation);
    const response = await fetch('http://127.0.0.1:5582/world', {
      method: 'POST', body: shiftRows(body, width, 2, offset), headers: { 'Content-Type': 'application/octet-stream' },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error('SD worker ' + response.status);
    const result = await response.arrayBuffer();
    if (result.byteLength !== width * height * 4) throw Error('Wrong SD frame size');
    const pixels = shiftRows(result, width, 1, -offset);
    // Publish color, matching reference depth and the original pose in one JS turn.
    [latest, older] = [older, latest];
    const copy = device.createCommandEncoder();
    copy.copyBufferToBuffer(pending, 0, latest.saved, 0, bytes);
    device.queue.writeTexture({ texture: raw ?? latest.painted }, pixels, { bytesPerRow: width * 4 }, [width, height]);
    if (upscale && raw) {
      const scale = copy.beginComputePass();
      scale.setPipeline(upscale);
      scale.setBindGroup(0, device.createBindGroup({
        layout: upscale.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: raw.createView() }, { binding: 1, resource: latest.painted.createView() }],
      }));
      scale.dispatchWorkgroups(Math.ceil(2 * width / 8), Math.ceil(2 * height / 8));
      scale.end();
    }
    device.queue.submit([copy.finish()]);
    latest.vp.copy(cameraAtCapture);
    latest.actors = actors;
    ready?.({ roomOnly, actors, vp: cameraAtCapture.toArray(), input: body, result: pixels, pose });
  }

  let snapshot: GPUTexture | undefined;
  return function draw(target: RenderTarget, camera: PerspectiveCamera, amount: number, send: boolean,
                       march: Texture, actors: DreamActor[], transition = 1, feedback = 0, room?: RenderTarget, variation = 0) {
    const color = backend.get(target.texture).texture;
    if (roomOnly !== !!room) return;
    const source = room ?? target;
    const depth = source.depthTexture && backend.get(source.depthTexture).texture;
    const input = room ? backend.get(room.texture).texture : color;
    const liveDepth = target.depthTexture && backend.get(target.depthTexture).texture;
    const flesh = backend.get(march).texture;
    if (!color || !input || !liveDepth || !depth || !flesh || color.format !== 'rgba16float') return;
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    transform.copy(vp).invert().toArray(values);
    values[34] = camera.projectionMatrix.elements[10];
    values[35] = camera.projectionMatrix.elements[14];
    // Always capture before painting. Only the explicit echo mode mixes in history.
    const job = send && !look ? request(input, depth, flesh, vp, actors, feedback, camera, variation) : undefined;
    if (look) {
      // Keep non-zombie regions in the proximity test so they reject the paint.
      actors = actors.map(a => ({ ...a, id: a.zombie ? look.actor.id : -1 }));
    }
    if (amount > 0) {
      upload(latestFrame, actors, latest, transition);
      // Both poses index regions in the same current draw order. The shader
      // only searches the current body once, even during the overlap.
      upload(frame, actors, transition < 1 ? older : latest, amount);
      const encoder = device.createCommandEncoder();
      const extra: GPUTextureView[] = [];
      if (room) {
        // A color attachment cannot be sampled during its own render pass.
        if (!snapshot || snapshot.width !== color.width || snapshot.height !== color.height) {
          snapshot?.destroy();
          snapshot = device.createTexture({
            size: [color.width, color.height], format: color.format,
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          });
        }
        encoder.copyTextureToTexture({ texture: color }, { texture: snapshot }, [color.width, color.height]);
        extra.push(liveDepth.createView(), input.createView(), snapshot.createView());
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: color.createView(), loadOp: 'load', storeOp: 'store' }],
      });
      pass.setPipeline(warp);
      pass.setBindGroup(0, bind(warp, depth, older.painted, older.saved, flesh, extra));
      pass.draw(3);
      pass.end();
      device.queue.submit([encoder.finish()]);
    }
    return job;
  };
}
