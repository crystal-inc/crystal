import {
  registerFont as pushFont,
  type RenderCoreFontExports,
} from '@repo/renderer/render-core/channels/registerFont';
import type { SceneMirrorReplayTarget } from '@repo/renderer/render-core/mirror';

interface SceneMirrorViewerModule extends RenderCoreFontExports {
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
  _register_asset_rgba(
    id: number,
    pointer: number,
    length: number,
    width: number,
    height: number,
  ): void;
  _set_background(bgColor: number, dotColor: number, pattern: number): void;
  _set_viewport(
    x: number,
    y: number,
    scale: number,
    width: number,
    height: number,
    dpr: number,
  ): void;
  _resize_surface(width: number, height: number): number;
  _render(nowMs: number, budgetMs: number): number;
}

/** A render-core that only shows a replayed scene mirror: no document, no input. */
export interface SceneMirrorViewer extends SceneMirrorReplayTarget {
  /** Show the scene through `camera`, sized to the canvas's current CSS box. */
  show(camera: { x: number; y: number; scale: number }): void;
  teardown(): void;
}

const VIEWER_WEBGL_ATTRIBUTES: WebGLContextAttributes = {
  stencil: true,
  antialias: false,
  alpha: false,
  depth: false,
  preserveDrawingBuffer: false,
};

/** Frames a replay may take to rasterize what is on screen before it stops trying. */
const MAX_SETTLE_FRAMES = 240;
/**
 * How long the first picture may hold the thread. Whatever runs next, the
 * document loading, holds it for seconds, so a picture left partial here
 * stays partial until then; finishing it now is the whole point.
 */
const FIRST_PICTURE_BUDGET_MS = 600;
/** One render call's budget; a frame also caps how many tiles it bakes. */
const FRAME_BUDGET_MS = 12;

/**
 * Load a standalone WebGL/WASM render-core onto `canvas`. It is separate from
 * the editor's renderer, which may be native Metal, and lives only until the
 * editor's own canvas has painted, so it owns its module and context outright.
 */
export async function loadSceneMirrorViewer(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
): Promise<SceneMirrorViewer> {
  const createModule = (await import('@repo/render-core/dist/render_core.js'))
    .default as unknown as () => Promise<SceneMirrorViewerModule>;
  signal.throwIfAborted();
  const module = await createModule();
  signal.throwIfAborted();
  const dpr = globalThis.devicePixelRatio || 1;
  const box = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(box.width * dpr));
  canvas.height = Math.max(1, Math.round(box.height * dpr));
  const context = canvas.getContext('webgl2', VIEWER_WEBGL_ATTRIBUTES);
  if (!context) throw new Error('No WebGL2 context for the scene mirror.');
  module.GL.makeContextCurrent(
    module.GL.registerContext(context, { majorVersion: 2 }),
  );
  if (
    module.ccall(
      'init_gl',
      'number',
      ['number', 'number'],
      [canvas.width, canvas.height],
    ) !== 0
  ) {
    throw new Error('The scene mirror renderer failed to initialize.');
  }

  let disposed = false;
  let frame = 0;
  const copyIn = <T>(bytes: Uint8Array, write: (pointer: number) => T): T => {
    const pointer = module._malloc(bytes.length);
    try {
      module.HEAPU8.set(bytes, pointer);
      return write(pointer);
    } finally {
      module._free(pointer);
    }
  };
  const settle = (remaining: number) => {
    frame = 0;
    if (disposed || signal.aborted || remaining <= 0) return;
    // Full (0) once every tile on screen has been rasterized.
    if (module._render(performance.now(), FRAME_BUDGET_MS) === 0) return;
    frame = requestAnimationFrame(() => settle(remaining - 1));
  };

  return {
    applyDeltas: (buffer) =>
      copyIn(new Uint8Array(buffer), (pointer) =>
        module._apply_deltas(pointer, buffer.byteLength),
      ),
    registerFont: (familyId, faceId, bytes, options) =>
      pushFont(module, familyId, faceId, bytes, options),
    registerAsset: (id, bytes) =>
      copyIn(bytes, (pointer) =>
        module._register_asset(id, pointer, bytes.length),
      ),
    registerAssetRgba: (id, rgba, width, height) =>
      copyIn(rgba, (pointer) =>
        module._register_asset_rgba(id, pointer, rgba.length, width, height),
      ),
    setBackground: (bgColor, dotColor, pattern) =>
      module._set_background(bgColor >>> 0, dotColor >>> 0, pattern >>> 0),
    show(camera) {
      if (disposed || signal.aborted) return;
      const box = canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(box.width * dpr));
      const height = Math.max(1, Math.round(box.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        module._resize_surface(width, height);
      }
      module._set_viewport(
        camera.x,
        camera.y,
        camera.scale,
        width,
        height,
        dpr,
      );
      if (frame) cancelAnimationFrame(frame);
      // The picture now, not over the next animation frames: whatever runs
      // next on this thread (the document loading) may hold it for seconds.
      const until = performance.now() + FIRST_PICTURE_BUDGET_MS;
      let status = 1;
      while (status !== 0 && performance.now() < until) {
        status = module._render(performance.now(), FRAME_BUDGET_MS);
      }
      if (status !== 0) settle(MAX_SETTLE_FRAMES);
    },
    teardown() {
      if (disposed) return;
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      try {
        context.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // Best effort: the canvas leaves the document either way.
      }
    },
  };
}
