// src/lab/sdf-zombie/webgpu/gpu-fence.ts
//
// THE GPU FENCE. Resolves once everything submitted so far has executed. Every
// fenced bench and capture waits on this. It used to be three's
// resolveTimestampsAsync(), which mapped a query buffer; three r188 turned that
// into a stub that resolves at once, which would have left the benches timing
// submission only, with no error.

interface FenceBackend {
  device?: { queue?: { onSubmittedWorkDone(): Promise<unknown> } } | null;
}

/** Await the GPU. Returns at once on a backend with no WebGPU device (the WebGL fallback). */
export async function awaitGpuIdle(renderer: { readonly backend: unknown }): Promise<void> {
  await (renderer.backend as FenceBackend | undefined)?.device?.queue?.onSubmittedWorkDone();
}
