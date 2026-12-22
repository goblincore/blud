// src/lab/sdf-zombie/webgpu/dream-gpu.ts
//
// Keep capture and completed color/depth pairs separate while the local worker is drawing.

import type {} from 'webgpu';
import { Matrix4, type PerspectiveCamera, type RenderTarget, type Texture, type WebGPURenderer } from 'three/webgpu';
import { dreamCapture, dreamWarp, DREAM_UPSCALE, DREAM_W, DREAM_H } from './dream.wgsl';

import { portraitRows } from './dream-portrait';
import { shiftRows, variationOffset } from './dream-state';
import { restoreLook, type DreamLook } from './dream-looks';
import { referencePose, type DreamReference } from './dream-reference';
import type { ZombieActor } from './game-actor';
import { packLitCurve, type LitCurve } from './dream-lit';
import { CURVE_DATA, FRAME_FLOATS, LIGHT_DATA, packMotion, type DreamActor } from './dream-motion';

type DreamLight = Pick<ZombieActor['view']['uniforms'], 'spotPos' | 'spotAxis' | 'spotColor' | 'spotCfg'>;
type Backend = { device: GPUDevice; get(o: object): { texture?: GPUTexture } };
export async function requestPainting(body: ArrayBuffer, width: number, variation: number, studioFace = false) {
  const offset = variationOffset(variation);
  const port = location.hostname === '127.0.0.1' && location.port ? Number(location.port) + 1 : 5582;
  const response = await fetch('http://127.0.0.1:' + port + '/world', {
    method: 'POST', body: shiftRows(body, width, 2, offset),
    headers: { 'Content-Type': 'application/octet-stream', ...(studioFace ? { 'X-Studio-Offset': String(offset) } : {}) },
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw Error('SD worker ' + response.status);
  const result = await response.arrayBuffer();
  if (result.byteLength !== body.byteLength / 2) throw Error('Wrong SD frame size');
  return { pixels: shiftRows(result, width, 1, -offset), cue: response.headers.get('X-Face-Cue') };
}

export function createDreamGpu(renderer: WebGPURenderer, sharp = true, roomOnly = false, ready?: (ref: DreamReference) => void, look?: DreamLook, size?: { width: number; height: number }) {
  const width = look?.width ?? size?.width ?? DREAM_W;
  const height = look?.height ?? size?.height ?? DREAM_H;
  const bytes = width * height * 8;
  const backend = renderer.backend as unknown as Backend;
  const device = backend.device;
  const capture = device.createComputePipeline({
    layout: 'auto', compute: { module: device.createShaderModule({ code: dreamCapture(width, height) }), entryPoint: 'capture' },
  });
  const shader = device.createShaderModule({ code: dreamWarp(width, height, height > width) });
  const makeWarp = (entryPoint: string) => device.createRenderPipeline({
    layout: 'auto', vertex: { module: shader, entryPoint: 'triangle' },
    fragment: { module: shader, entryPoint, targets: [{
      format: 'rgba16float', writeMask: GPUColorWrite.RED | GPUColorWrite.GREEN | GPUColorWrite.BLUE,
      blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
        alpha: { srcFactor: 'zero', dstFactor: 'one' },
      },
    }] },
  });
  const warp = makeWarp(roomOnly ? 'roomWarp' : 'warp');
  let sprite: GPURenderPipeline | undefined, lit: GPURenderPipeline | undefined;
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const upscale = sharp && !look ? device.createComputePipeline({
    layout: 'auto', compute: { module: device.createShaderModule({ code: DREAM_UPSCALE }), entryPoint: 'upscale' },
  }) : null;
  const raw = upscale ? device.createTexture({
    size: [width, height], format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  }) : null;
  const double = !!upscale || !!look?.portrait;
  const history = () => ({
    painted: device.createTexture({
      size: double ? [2 * width, 2 * height] : [width, height],
      format: 'rgba8unorm', viewFormats: ['rgba8unorm-srgb'],
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | (upscale ? GPUTextureUsage.STORAGE_BINDING : 0),
    }),
    saved: device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }),
    vp: new Matrix4(),
    actors: [] as DreamActor[],
  });
  const sampleView = (image: GPUTexture) => image.createView({
    format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING,
  });
  let latest = history(), older = history();
  function paintHead(head: number[], detail: Uint32Array) {
    portraitRows(width, head, detail, (x, y, row) => {
      device.queue.writeTexture({ texture: latest.painted, origin: [x,y] }, row, {}, [row.length,1]);
    });
  }
  if (look) {
    const { rgba, depth, head } = restoreLook(look);
    latest.actors = [look.actor];
    latest.vp.fromArray(look.vp);
    device.queue.writeBuffer(latest.saved, 0, depth);
    if (look.portrait) {
      const enlarged = new Uint32Array(4*rgba.length);
      for (let i = 0; i < rgba.length; i++) {
        const j = 2*i + 2*width*Math.floor(i/width);
        enlarged[j] = enlarged[j+1] = enlarged[j+2*width] = enlarged[j+2*width+1] = rgba[i]!;
      }
      device.queue.writeTexture({ texture: latest.painted }, enlarged, { bytesPerRow: width*8 }, [width*2, height*2]);
      paintHead(head, look.portrait);
    } else device.queue.writeTexture({ texture: latest.painted }, rgba, { bytesPerRow: width * 4 }, [width, height]);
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
      entries: [depth.createView(), pipeline === capture ? image.createView() : sampleView(image), { buffer: pixels }, { buffer: frame }, sampler,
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
    const { pixels } = await requestPainting(body, width, variation);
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
    // Hit masks belong to the live draw only, never to a kept skin.
    actors = actors.map(({ wounds, ...pose }) => pose);
    latest.actors = actors;
    ready?.({ width, height, roomOnly, actors, vp: cameraAtCapture.toArray(), input: body, result: pixels, pose });
  }

  let snapshot: GPUTexture | undefined;
  function draw(target: RenderTarget, camera: PerspectiveCamera, amount: number, send: boolean,
                       march: Texture, actors: DreamActor[], transition = 1, feedback = 0, room?: RenderTarget, variation = 0,
                       preview: 'scene' | 'sprite' | 'lit' = 'scene', lighting?: { uniforms: DreamLight | undefined; contrast: boolean; curve: LitCurve }) {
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
    // Use the same live beam as the SDF body, including flicker and muzzle flash.
    if (preview === 'lit') {
      const light = lighting?.uniforms;
      if (lighting && light) {
        light.spotPos.value.toArray(values, LIGHT_DATA);
        light.spotAxis.value.toArray(values, LIGHT_DATA + 4);
        light.spotColor.value.toArray(values, LIGHT_DATA + 8);
        values[LIGHT_DATA + 11] = lighting.contrast ? 1 : 0;
        light.spotCfg.value.toArray(values, LIGHT_DATA + 12);
        packLitCurve(values, CURVE_DATA, lighting.curve);
      } else values.fill(0, LIGHT_DATA);
    }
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
      const pipeline = preview === 'lit' ? (lit ??= makeWarp('litWarp'))
        : preview === 'sprite' ? (sprite ??= makeWarp('spriteWarp')) : warp;
      if (room || preview === 'lit') {
        // A color attachment cannot be sampled during its own render pass.
        if (!snapshot || snapshot.width !== color.width || snapshot.height !== color.height) {
          snapshot?.destroy();
          snapshot = device.createTexture({
            size: [color.width, color.height], format: color.format,
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          });
        }
        encoder.copyTextureToTexture({ texture: color }, { texture: snapshot }, [color.width, color.height]);
        extra.push(snapshot.createView());
        if (room) extra.push(liveDepth.createView(), input.createView());
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: color.createView(), loadOp: 'load', storeOp: 'store' }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bind(pipeline, depth, older.painted, older.saved, flesh, extra));
      pass.draw(3);
      pass.end();
      device.queue.submit([encoder.finish()]);
    }
    return job;
  }
  return Object.assign(draw, { paintHead });
}
