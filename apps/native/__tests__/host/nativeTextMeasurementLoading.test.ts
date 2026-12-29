/** Exercise the production loader and real WASM, including native streaming stalls. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NativeTextMeasurementCore } from '../../src/host/render-core/textMeasurementCore';

const binary = readFileSync(
  resolve(process.cwd(), '../../packages/render-core/dist/render_core.wasm'),
);
const cores: NativeTextMeasurementCore[] = [];
let createNativeTextMeasurementCore: typeof import('../../src/host/render-core/textMeasurementCore').createNativeTextMeasurementCore;

beforeEach(async () => {
  vi.resetModules();
  ({ createNativeTextMeasurementCore } =
    await import('../../src/host/render-core/textMeasurementCore'));
});

function core(): NativeTextMeasurementCore {
  const created = createNativeTextMeasurementCore(undefined, 1_500);
  cores.push(created);
  return created;
}

afterEach(() => {
  for (const created of cores.splice(0)) created.teardown();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the native measurement WASM loader', () => {
  it('shares an early compilation with the first canvas without a speculative heap', async () => {
    const { getCompiledMeasurementModule } =
      await import('../../src/host/render-core/textMeasurementCore');
    const fetchWasm = vi.fn(
      async () =>
        new Response(new Uint8Array(binary), {
          headers: { 'content-type': 'application/wasm' },
        }),
    );
    vi.stubGlobal('fetch', fetchWasm);
    const instantiate = vi.spyOn(WebAssembly, 'instantiate');
    const module = await getCompiledMeasurementModule();
    expect(instantiate).not.toHaveBeenCalled();
    await core().whenReady();
    expect(
      instantiate.mock.calls.filter(([input]) => input === module),
    ).toHaveLength(1);
    expect(fetchWasm).toHaveBeenCalledOnce();
  });

  it('fetches and compiles the measurement module once when a split mounts two canvases', async () => {
    const fetchWasm = vi.fn(
      async () =>
        new Response(new Uint8Array(binary), {
          headers: { 'content-type': 'application/wasm' },
        }),
    );
    vi.stubGlobal('fetch', fetchWasm);
    const compile = vi.spyOn(WebAssembly, 'compileStreaming');
    const first = core();
    const second = core();
    await Promise.all([first.whenReady(), second.whenReady()]);
    expect(fetchWasm).toHaveBeenCalledOnce();
    expect(compile).toHaveBeenCalledOnce();

    first.teardown();
    await expect(second.whenReady()).resolves.toBeUndefined();
  });

  it('becomes ready when native streaming needs an independent body drain', async () => {
    let bodyDrained!: () => void;
    const drained = new Promise<void>((resolve) => {
      bodyDrained = resolve;
    });
    const compile = WebAssembly.compile.bind(WebAssembly);
    vi.stubGlobal('fetch', async () => {
      const response = new Response(new Uint8Array(binary), {
        headers: { 'content-type': 'application/wasm' },
      });
      const clone = response.clone.bind(response);
      vi.spyOn(response, 'clone').mockImplementation(() => {
        const copied = clone();
        const read = copied.arrayBuffer.bind(copied);
        vi.spyOn(copied, 'arrayBuffer').mockImplementation(async () => {
          const bytes = await read();
          bodyDrained();
          return bytes;
        });
        return copied;
      });
      return response;
    });
    // Reproduce the native boundary: streaming progresses with an independent
    // body reader; byte-only instantiation also missed the native look budget.
    // Compilation and the resulting isolated instance still use the real WASM.
    vi.spyOn(WebAssembly, 'compileStreaming').mockImplementation(async () => {
      await drained;
      return compile(binary);
    });
    vi.spyOn(WebAssembly, 'instantiateStreaming').mockImplementation(
      async (_response, imports) => {
        await drained;
        const module = await compile(binary);
        return { module, instance: new WebAssembly.Instance(module, imports) };
      },
    );
    // Only an instance of the compiled module arrives; one from bytes never does.
    const instantiate = WebAssembly.instantiate.bind(WebAssembly);
    vi.spyOn(WebAssembly, 'instantiate').mockImplementation(((
      source: BufferSource | WebAssembly.Module,
      imports?: WebAssembly.Imports,
    ) =>
      source instanceof WebAssembly.Module
        ? instantiate(source, imports)
        : new Promise<never>(() => {})) as typeof WebAssembly.instantiate);

    await expect(core().whenReady()).resolves.toBeUndefined();
  });

  it('refuses an unsuccessful asset response even if its body is valid WASM', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(new Uint8Array(binary), {
          status: 503,
          headers: { 'content-type': 'application/wasm' },
        }),
    );

    await expect(core().whenReady()).rejects.toThrow(/503/);
  });

  it('rejects invalid WASM without leaving the factory waiting for a callback', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(new Uint8Array([1, 2, 3, 4]), {
          headers: { 'content-type': 'application/wasm' },
        }),
    );

    await expect(core().whenReady()).rejects.toBeInstanceOf(
      WebAssembly.CompileError,
    );
  });

  it('preserves a failed asset fetch as a readiness failure', async () => {
    const failure = new Error('measurement asset unavailable');
    const fetchWasm = vi
      .fn(
        async () =>
          new Response(new Uint8Array(binary), {
            headers: { 'content-type': 'application/wasm' },
          }),
      )
      .mockRejectedValueOnce(failure);
    vi.stubGlobal('fetch', fetchWasm);

    await expect(core().whenReady()).rejects.toBe(failure);
    await expect(core().whenReady()).resolves.toBeUndefined();
    expect(fetchWasm).toHaveBeenCalledTimes(2);
  });
});
