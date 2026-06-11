/**
 * Spike #0a — minimal loader for the Skia/Rust WASM renderer (`@repo/render-core`).
 *
 * The Emscripten glue (`render_core.js`, MODULARIZE=1 + EXPORT_ES6=1) default-exports
 * an async factory: `createModule(): Promise<Module>`. The factory resolves once the
 * runtime is initialized (Rust `fn main` is a no-op, so nothing draws at boot).
 *
 * GL init is JS-side: Rust does NOT create the WebGL2 context. We create the context
 * here, register it with Emscripten's GL manager, make it current, then call the
 * Rust `init_gl(width, height)` which wraps the ALREADY-CURRENT context into a Ganesh
 * Skia surface. `stencil: true` is REQUIRED — the surface is created with 8 stencil
 * bits and init fails without a stencil buffer.
 */

/** Minimal subset of the Emscripten module we touch. */
export interface RenderCoreModule {
  GL: {
    registerContext: (
      ctx: WebGL2RenderingContext,
      attrs: { majorVersion: number; minorVersion?: number },
    ) => number;
    makeContextCurrent: (handle: number) => void;
  };
  ccall: (
    name: string,
    returnType: string | null,
    argTypes: string[],
    args: unknown[],
  ) => number;
  _draw_frame: (x: number, y: number) => void;
}

export interface LoadedRenderCore {
  module: RenderCoreModule;
  /** Draw one frame: clears + draws the 120×120 blue rect at (x, y) world coords. */
  drawFrame: (x: number, y: number) => void;
}

/**
 * Load the WASM module, bind it to `canvas`'s WebGL2 context, and run `init_gl`.
 * Throws if the GL context can't be acquired or if `init_gl` returns non-zero.
 */
export async function loadRenderCore(canvas: HTMLCanvasElement): Promise<LoadedRenderCore> {
  const createModule = (
    await import('@repo/render-core/dist/render_core.js')
  ).default as unknown as (arg?: Record<string, unknown>) => Promise<RenderCoreModule>;

  const module = await createModule();

  const ctx = canvas.getContext('webgl2', {
    stencil: true, // REQUIRED — Ganesh surface uses 8 stencil bits.
    antialias: false,
    alpha: false,
    depth: false,
    preserveDrawingBuffer: false,
  });
  if (!ctx) {
    throw new Error('Failed to acquire a WebGL2 context (stencil required).');
  }

  const handle = module.GL.registerContext(ctx, { majorVersion: 2 });
  module.GL.makeContextCurrent(handle);

  const rc = module.ccall(
    'init_gl',
    'number',
    ['number', 'number'],
    [canvas.width, canvas.height],
  );
  if (rc !== 0) {
    throw new Error(`init_gl returned ${rc} (expected 0).`);
  }

  return {
    module,
    drawFrame: (x: number, y: number) => module._draw_frame(x, y),
  };
}
