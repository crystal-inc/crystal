import {
  createRenderCoreTextLayoutMetricsTransport,
  type RenderCoreTextMetricsExports,
} from '@repo/renderer/render-core/readback/TextLayoutMetricsChannel';
import type { RenderCoreExportExports } from '@repo/renderer';
import {
  registerFont as pushFont,
  type RenderCoreFontExports,
} from '@repo/renderer/render-core/channels/registerFont';
import type { PreviewHost } from '@/features/workspace-preview/generation/renderWorkspacePreviewJob';

type PreviewRenderCoreModule = RenderCoreExportExports &
  RenderCoreFontExports &
  RenderCoreTextMetricsExports & {
    GL: {
      registerContext(
        context: WebGL2RenderingContext,
        attributes: { majorVersion: number; minorVersion?: number },
      ): number;
      makeContextCurrent(handle: number): void;
    };
    ccall(
      name: string,
      returnType: string | null,
      argumentTypes: string[],
      arguments_: unknown[],
    ): number;
    _apply_deltas(pointer: number, length: number): number;
    _register_asset(id: number, pointer: number, length: number): void;
  };

export const WORKSPACE_PREVIEW_WEBGL_ATTRIBUTES: WebGLContextAttributes = {
  stencil: true,
  antialias: false,
  alpha: false,
  depth: false,
  preserveDrawingBuffer: false,
};

/** A preview bakes on a canvas of its own: a DOM one, or one a worker holds. */
export type PreviewCanvas = HTMLCanvasElement | OffscreenCanvas;

export interface PreviewRenderCoreOptions {
  /**
   * render-core's wasm, already fetched. A worker started from a Blob cannot
   * resolve the module's own URL against its location, so it is handed the
   * bytes instead of fetching them.
   */
  readonly wasmBinary?: ArrayBuffer;
}

/** `render_core.js`'s default export: instantiates one render-core module. */
export type PreviewRenderCoreFactory = (
  moduleArg?: Record<string, unknown>,
) => Promise<unknown>;

/**
 * Create the isolated WebGL/WASM host used only to bake previews, from
 * render-core's module factory. `loadPreviewRenderCore` loads that factory on
 * demand for the editor; a worker inlined as one Blob cannot load a split
 * chunk, so it imports the factory with itself and calls this directly.
 */
export async function createPreviewRenderCoreHost(
  canvas: PreviewCanvas,
  factory: PreviewRenderCoreFactory,
  options: PreviewRenderCoreOptions = {},
): Promise<PreviewHost> {
  const createModule = factory as unknown as (
    moduleArg?: Record<string, unknown>,
  ) => Promise<PreviewRenderCoreModule>;
  const module = await createModule(
    options.wasmBinary
      ? {
          wasmBinary: options.wasmBinary,
          // Never resolve the wasm's URL: the bytes are already here.
          locateFile: (path: string) => path,
        }
      : undefined,
  );
  const getContext = (): WebGL2RenderingContext | null =>
    canvas.getContext(
      'webgl2',
      WORKSPACE_PREVIEW_WEBGL_ATTRIBUTES,
    ) as WebGL2RenderingContext | null;
  const initialContext = getContext();
  if (!initialContext) {
    throw new Error(
      'Failed to acquire a WebGL2 context for workspace preview (stencil required).',
    );
  }
  let context: WebGL2RenderingContext = initialContext;

  let contextLost = false;
  let disposed = false;
  const ownedContexts = new Set<WebGL2RenderingContext>([context]);

  const initializeContext = (
    nextContext: WebGL2RenderingContext,
    operation: 'init_gl' | 'reinit_gl',
  ): void => {
    const handle = module.GL.registerContext(nextContext, { majorVersion: 2 });
    module.GL.makeContextCurrent(handle);
    const status = module.ccall(
      operation,
      'number',
      ['number', 'number'],
      [canvas.width, canvas.height],
    );
    if (status !== 0) {
      throw new Error(`${operation} returned ${status} for workspace preview.`);
    }
  };

  const onContextLost = (event: Event): void => {
    event.preventDefault();
    contextLost = true;
  };
  const onContextRestored = (): void => {
    if (disposed) return;
    contextLost = true;
    try {
      const restored = getContext();
      if (!restored) return;
      ownedContexts.add(restored);
      initializeContext(restored, 'reinit_gl');
      context = restored;
      contextLost = false;
    } catch {
      // The next preview observes `isContextLost()` and fails explicitly.
    }
  };
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  canvas.addEventListener('webglcontextrestored', onContextRestored, false);

  const teardown = (): void => {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', onContextLost, false);
    canvas.removeEventListener(
      'webglcontextrestored',
      onContextRestored,
      false,
    );
    for (const ownedContext of ownedContexts) {
      try {
        ownedContext.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // Best-effort release: teardown must remain idempotent during route cleanup.
      }
    }
  };

  try {
    initializeContext(context, 'init_gl');
  } catch (error) {
    teardown();
    throw error;
  }

  return {
    rasterExport: module,
    textLayoutMetrics: createRenderCoreTextLayoutMetricsTransport(module),
    isContextLost: () => contextLost || context.isContextLost?.() === true,
    teardown,
    applyDeltas(buffer) {
      const bytes = new Uint8Array(buffer);
      const pointer = module._malloc(bytes.length);
      try {
        module.HEAPU8.set(bytes, pointer);
        return module._apply_deltas(pointer, bytes.length);
      } finally {
        module._free(pointer);
      }
    },
    registerAsset(assetId, bytes) {
      const pointer = module._malloc(bytes.length);
      try {
        module.HEAPU8.set(bytes, pointer);
        module._register_asset(assetId, pointer, bytes.length);
      } finally {
        module._free(pointer);
      }
    },
    registerFont: (familyId, faceId, bytes, options) =>
      pushFont(module, familyId, faceId, bytes, options),
  };
}
