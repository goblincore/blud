// src/lab/sdf-zombie/webgpu/dream-state.ts
//
// Select the latest usable dream image and limit the local worker to one request.

// Keep the portrait, fixed-size and training tools on their existing previews.
export function soloPreview(params: URLSearchParams, solo: boolean, trackActors: boolean) {
  const canSupersample = solo && params.get('dreamRes') !== '640' && params.get('dreamStudio') !== 'portrait';
  const regular = canSupersample && params.get('dreamRelightData') !== '1';
  const enabled = (key: string) => params.has(key) ? params.get(key) === '1' : regular;
  return {
    canSupersample,
    native: canSupersample && enabled('dreamNative'),
    neural: solo && trackActors && enabled('dreamNeural'),
  };
}

// A zero override uses the current capture unchanged. Only regular Solo
// offers larger live rolls. Portrait mode owns Shift+I for face refinement.
export function liveRollWidth(canSupersample: boolean, shift: boolean, alt: boolean) {
  if (!shift && !alt) return canSupersample ? 640 : 0;
  if (!canSupersample || (shift && alt)) return undefined;
  return shift ? 1024 : 896;
}

export class DreamState {
  enabled = true;
  frames = 0;
  received = 0;
  busy = false;
  ms = 0;
  fps = 0;
  failed = 0;
  updated = -Infinity;
  retry = 0;
  mode: DreamMode = 'blend';
  private duration = 0;
  private generation = 0;

  private requested = false;

  constructor(readonly manual = false) {}

  requestOnce() {
    if (!this.manual || this.busy) return;
    this.enabled = true;
    this.requested = true;
  }

  cycle() {
    this.mode = modes[(modes.indexOf(this.mode) + 1) % modes.length]!;
  }

  get label() {
    const fraction = weights[this.mode];
    return fraction ? 'echo ' + Math.round(fraction * 100) + '%' : this.mode;
  }

  select(mode: string | null) {
    this.mode = modes.find(m => m === mode) ?? 'blend';
  }

  // Time on the wall, independent of bullet time and the number of game draws.
  transition(now: number) {
    if (!this.duration || this.mode === 'cut') return 1;
    const t = Math.min(1, Math.max(0, (now - this.updated) / this.duration));
    return t * t * (3 - 2 * t);
  }

  feedback(now: number) {
    return weights[this.mode] * this.amount(now);
  }

  toggle() {
    this.duration = 0;
    this.enabled = !this.enabled;
    if (this.manual) { this.requested = false; return; }
    this.generation++;
    this.updated = -Infinity;
  }

  amount(now: number) {
    if (this.manual) return Number(this.enabled && this.received > 0);
    // A successful replacement should never flash the raw scene for one frame.
    // Fade to gameplay if the worker goes away or stalls for several seconds.
    return this.enabled ? Math.min(1, Math.max(0, (this.updated + 4000 - now) / 500)) : 0;
  }

  canSend(now: number) {
    return this.enabled && !this.busy && (this.manual ? this.requested : now >= this.retry);
  }

  async track(job: Promise<void>, start: number, clock: () => number) {
    const generation = this.generation;
    this.requested = false;
    this.busy = true;
    try {
      await job;
      if (this.generation === generation) {
        const end = clock();
        // Skip expired history on recovery and on the first result after a toggle.
        this.retry = 0;
        this.duration = !this.manual && this.amount(end) === 1 ? Math.min(1200, (end - start) * 0.55) : 0;
        this.updated = end;
        this.ms = Math.round(this.updated - start);
        this.received++;
      }
    } catch (error) {
      this.failed++;
      this.retry = clock() + 2500;
      if (this.failed === 1) console.warn('[dream]', error);
    } finally {
      this.busy = false;
    }
  }
}

const weights = { blend: 0, echo: .2, echo40: .4, echo60: .6, cut: 0 } as const;
export type DreamMode = keyof typeof weights;
const modes = Object.keys(weights) as DreamMode[];

// The running local model uses fixed noise. Move the scene across that noise
// in latent-pixel increments, then undo the offset before projection or saving.
export function variationOffset(index: number) {
  const offsets = [0, 8, -8, 16, -16, 24, -24, 32, -32];
  return offsets[index % offsets.length]!;
}

export function shiftRows(buffer: ArrayBuffer, width: number, words: number, offset: number) {
  if (!offset) return buffer;
  const input = new Uint32Array(buffer);
  const result = new Uint32Array(input.length);
  const stride = width * words;
  const shift = ((offset % width + width) % width) * words;
  for (let row = 0; row < input.length; row += stride) {
    const split = row + stride - shift;
    result.set(input.subarray(split, row + stride), row);
    result.set(input.subarray(row, split), row + shift);
  }
  return result.buffer;
}
