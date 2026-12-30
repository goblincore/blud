// src/lab/sdf-zombie/webgpu/mauler-shutter.ts
//
// Give fast Mauler limbs a short exposure over the completed flesh, skin and skinned kit.

import type {} from 'webgpu';
import type { Vec3 } from '../types';
import { lerp } from '../vec';
import type { GameContext } from './game-context';
import type { Backend } from './dream-gpu';
import { simTimeMs } from './sim-clock';
import { BULLET_TIME, worldScaleAt } from '../bullet-time';

type Pose = { names: readonly string[]; points: Vec3[] };
type View = { matrix: readonly number[]; focal: number; height: number };
type Sweep = { a: Vec3; b: Vec3; radius: number; velocity: [number, number, number, number] };

// View space with positive depth. Use today's camera for both poses so a pan,
// recoil or a change in FOV never creates motion on a stationary creature.
function eye(p: Vec3, m: readonly number[]): Vec3 {
  const row = (i: number) => m[i]! * p[0] + m[i+4]! * p[1] + m[i+8]! * p[2] + m[i+12]!;
  return [row(0), row(1), -row(2)];
}

function motion(a: Vec3, old: Vec3, view: View, dtMs: number): [number, number] {
  const dx = a[0]/a[2] - old[0]/old[2], dy = old[1]/old[2] - a[1]/a[2];
  const pixels = Math.hypot(dx, dy) * view.focal;
  const scale = view.height / 540;
  // 16 ms shutter. Ease out small movements and cap the total width of the trace.
  const width = Math.min(18 * scale, Math.max(0, pixels * 16 / dtMs - 1.8 * scale));
  const gain = width * view.focal / Math.max(.001, pixels);
  return [dx * gain, dy * gain];
}

export function maulerSweeps(pose: Pose, previous: Pose | undefined, dtMs: number, view: View): Sweep[] {
  const sweeps: Sweep[] = [];
  if (!previous || !(dtMs > 0 && dtMs <= 90)) return sweeps;
  const point = (p: Pose, name: string) => p.points[p.names.indexOf(name)];
  const root = point(pose, 'hips'), last = point(previous, 'hips');
  if (!root || !last || Math.hypot(root[0]-last[0], root[1]-last[1], root[2]-last[2]) > .65) return sweeps;

  for (const side of ['L', 'R']) {
    function segment(from: string, to: string, radius: number, extension = 0) {
      const start = point(pose, from+side), end = point(pose, to+side);
      const oldStart = point(previous!, from+side), oldEnd = point(previous!, to+side);
      if (!start || !end || !oldStart || !oldEnd) return;
      // The knuckles and hooks continue beyond the wrist joint.
      const a = eye(start, view.matrix), oldA = eye(oldStart, view.matrix);
      const b = eye(extension ? lerp(start, end, 1 + extension) : end, view.matrix);
      const oldB = eye(extension ? lerp(oldStart, oldEnd, 1 + extension) : oldEnd, view.matrix);
      if (Math.min(a[2], b[2], oldA[2], oldB[2]) < .10) return;
      const va = motion(a, oldA, view, dtMs), vb = motion(b, oldB, view, dtMs);
      if (Math.max(Math.hypot(...va), Math.hypot(...vb)) >= 1.5) {
        sweeps.push({ a, b, radius, velocity: [...va, ...vb] });
      }
    }
    segment('knee', 'foot', .15);
    segment('shoulder', 'elbow', .215);
    segment('elbow', 'hand', .187, .44);
  }
  return sweeps;
}

const LIMIT = 24;
const SHUTTER = /* wgsl */ `
struct Limb { a: vec4f, b: vec4f, velocity: vec4f }
struct Frame { camera: vec4f, clip: vec4f, limbs: array<Limb, ${LIMIT}> }
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var depth: texture_depth_2d;
struct Vertex {
  @builtin(position) pos: vec4f,
  @location(0) @interpolate(flat) index: u32,
}

fn pixel(v: vec3f) -> vec2f {
  return frame.camera.zw + frame.camera.xy * v.xy / v.z;
}

// Cover only a fast limb's projected bounds, including half the exposure on either side.
@vertex fn quad(@builtin(vertex_index) i: u32, @builtin(instance_index) j: u32) -> Vertex {
  let p = frame.limbs[j];
  let a = pixel(p.a.xyz);
  let b = pixel(p.b.xyz);
  let radius = p.a.w * frame.camera.x / max(.1,min(p.a.z,p.b.z)-p.a.w);
  let margin = vec2f(radius) + .5*max(abs(p.velocity.xy),abs(p.velocity.zw));
  let t = array<vec2f,6>(vec2f(0,0),vec2f(1,0),vec2f(0,1),vec2f(0,1),vec2f(1,0),vec2f(1,1));
  let xy = mix(min(a,b)-margin,max(a,b)+margin,t[i]);
  let ndc = xy / vec2f(textureDimensions(image)) * vec2f(2,-2) + vec2f(-1,1);
  return Vertex(vec4f(ndc,0,1),j);
}

fn eyePoint(at: vec2i) -> vec3f {
  let z = frame.clip.y / (textureLoad(depth,at,0) + frame.clip.x);
  return vec3f((vec2f(at)+.5-frame.camera.zw) / frame.camera.xy * z, z);
}

fn weight(p: vec3f, limb: Limb) -> f32 {
  let d = p - limb.a.xyz;
  let axis = limb.b.xyz - limb.a.xyz;
  let gap = d - axis*saturate(dot(d,axis)/max(.0001,dot(axis,axis)));
  return 1.0-smoothstep(.73,1.0,dot(gap,gap)/(limb.a.w*limb.a.w));
}

@fragment fn expose(v: Vertex) -> @location(0) vec4f {
  let limb = frame.limbs[v.index];
  let a = pixel(limb.a.xyz);
  let axis = pixel(limb.b.xyz) - a;
  let t = saturate(dot(v.pos.xy-a,axis)/max(1.,dot(axis,axis)));
  let delta = mix(limb.velocity.xy,limb.velocity.zw,t);
  if (dot(delta,delta) < 1.) { discard; }
  let at = vec2i(v.pos.xy);
  let center = eyePoint(at);
  if (center.z < min(limb.a.z,limb.b.z)-limb.a.w) { discard; }
  let here = weight(center,limb);
  let base = textureLoad(image,at,0);
  let hi = vec2i(textureDimensions(image))-1;
  var sum = vec3f(0);
  for (var k = -3; k <= 3; k++) {
    if (k == 0) { continue; }
    let q = clamp(vec2i(v.pos.xy + delta*(f32(k)/6.)),vec2i(0),hi);
    let tap = eyePoint(q);
    // Background can receive a moving silhouette, never the other way round
    // through a nearer obstruction. Distant wall texels never blur each other.
    let take = select(here,weight(tap,limb),tap.z < center.z);
    sum += take * (textureLoad(image,q,0).rgb - base.rgb);
  }
  if (all(sum == vec3f(0))) { discard; }
  return vec4f(base.rgb+sum/7.,base.a);
}
`;

function shutterPass(device: GPUDevice) {
  const module = device.createShaderModule({ code: SHUTTER, label: 'Mauler limb exposure' });
  const pipeline = device.createRenderPipeline({
    layout: 'auto', vertex: { module, entryPoint: 'quad' },
    fragment: { module, entryPoint: 'expose', targets: [{ format: 'rgba16float' }] },
  });
  const data = new Float32Array(8 + 12 * LIMIT);
  const uniform = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let copy: GPUTexture | undefined;
  return {
    dispose() { copy?.destroy(); uniform.destroy(); },
    draw(color: GPUTexture, depth: GPUTexture, projection: readonly number[], sweeps: Sweep[]) {
      const { width, height } = color;
      if (!copy || copy.width !== width || copy.height !== height) {
        copy?.destroy();
        copy = device.createTexture({ size: [width, height], format: color.format,
          usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
      }
      data.set([width*projection[0]!/2, -height*projection[5]!/2,
        width*(1-projection[8]!)/2, height*(1+projection[9]!)/2, projection[10]!, projection[14]!]);
      const count = Math.min(LIMIT, sweeps.length);
      for (let i = 0; i < count; i++) {
        const s = sweeps[i]!;
        data.set([...s.a, s.radius, ...s.b, s.radius, ...s.velocity], 8 + 12*i);
      }
      device.queue.writeBuffer(uniform, 0, data);
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToTexture({ texture: color }, { texture: copy }, [width, height]);
      const pass = encoder.beginRenderPass({ label: 'Mauler shutter',
        colorAttachments: [{ view: color.createView(), loadOp: 'load', storeOp: 'store' }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: uniform } }, { binding: 1, resource: copy.createView() },
        { binding: 2, resource: depth.createView() },
      ] }));
      pass.draw(6, count);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}

export function createMaulerShutter(ctx: GameContext) {
  const { camera, renderer } = ctx.boot.handle;
  const backend = renderer.backend as unknown as Backend;
  let gpu: ReturnType<typeof shutterPass> | undefined;
  const previous = new WeakMap<object, { pose: Pose; frame: number }>();
  let frame = 0, lastMs = 0;
  const dispose = () => { gpu?.dispose(); gpu = undefined; };
  window.addEventListener('pagehide', dispose);
  import.meta.hot?.dispose(() => { dispose(); window.removeEventListener('pagehide', dispose); });

  return () => {
    const { postAa, sdfLayer, drawnActors } = ctx.render;
    const now = simTimeMs();
    const elapsed = now - lastMs;
    lastMs = now;
    frame++;
    const target = postAa.captureTarget;
    if (ctx.demo.wanderFrozen || ctx.demo.simLocked || sdfLayer.outputTarget !== target || !target.depthTexture) return;
    let sweeps: Sweep[] | undefined;
    for (const actor of drawnActors) {
      const name = actor.characterName();
      if ((name !== 'mauler' && name !== 'mauler-iron') || actor.motionFrame()?.collapsed) continue;
      const before = previous.get(actor);
      const pose = actor.rigJoints();
      previous.set(actor, { pose, frame });
      if (!before || before.frame !== frame - 1) continue;
      const speed = worldScaleAt(ctx.player.bulletTime.intensity, BULLET_TIME.worldScale);
      const moving = maulerSweeps(pose, before.pose, elapsed / speed, {
        matrix: camera.matrixWorldInverse.elements, height: target.height,
        focal: camera.projectionMatrix.elements[5] * target.height / 2,
      });
      if (moving.length) (sweeps ??= []).push(...moving);
    }
    if (!sweeps) return;
    const color = backend.get(target.texture).texture, depth = backend.get(target.depthTexture).texture;
    if (!color || color.format !== 'rgba16float' || !depth) return;
    (gpu ??= shutterPass(backend.device)).draw(color, depth, camera.projectionMatrix.elements, sweeps);
  };
}
