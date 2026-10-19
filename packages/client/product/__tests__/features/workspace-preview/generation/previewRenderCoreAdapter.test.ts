import { afterEach, describe, expect, it, vi } from 'vitest';
import { installClientHost } from '@/platform';
import { loadEditorRenderCoreForPreview } from '@/features/editor/core/render-core/previewRenderCoreAdapter';

const createModule = vi.hoisted(() => vi.fn());
const bootstrapBundledFonts = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('@repo/render-core/dist/render_core.js', () => ({
  default: createModule,
}));

vi.mock('@/features/editor/core/fonts/bootstrapBundledFonts', () => ({
  bootstrapBundledFonts,
}));

let releaseHost: (() => void) | null = null;

afterEach(() => {
  releaseHost?.();
  releaseHost = null;
  vi.clearAllMocks();
});

describe('loadEditorRenderCoreForPreview', () => {
  it('loads an independent WASM preview host while the visible renderer is native', async () => {
    const loseContext = vi.fn();
    const context = {
      getExtension: vi.fn(() => ({ loseContext })),
      isContextLost: vi.fn(() => false),
    } as unknown as WebGL2RenderingContext;
    const canvas = {
      width: 960,
      height: 600,
      getContext: vi.fn(() => context),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const module = createPreviewModule();
    createModule.mockResolvedValue(module);
    installNativeVisibleHost();

    const host = await loadEditorRenderCoreForPreview(canvas);

    expect(bootstrapBundledFonts).toHaveBeenCalledOnce();
    expect(createModule).toHaveBeenCalledOnce();
    expect(canvas.getContext).toHaveBeenCalledWith(
      'webgl2',
      expect.objectContaining({ stencil: true }),
    );
    expect(host.rasterExport).toBe(module);
    expect(host.isContextLost()).toBe(false);

    host.teardown();
    host.teardown();
    expect(loseContext).toHaveBeenCalledOnce();
    expect(canvas.removeEventListener).toHaveBeenCalledTimes(2);
  });

  it('reinitializes the preview host after its WebGL context is restored', async () => {
    const listeners = new Map<string, EventListener>();
    const firstContext = createContext();
    const restoredContext = createContext();
    const canvas = {
      width: 960,
      height: 600,
      getContext: vi
        .fn()
        .mockReturnValueOnce(firstContext)
        .mockReturnValueOnce(restoredContext),
      addEventListener: vi.fn((type: string, listener: EventListener) => {
        listeners.set(type, listener);
      }),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const module = createPreviewModule();
    createModule.mockResolvedValue(module);
    installNativeVisibleHost();

    const host = await loadEditorRenderCoreForPreview(canvas);
    const contextLost = listeners.get('webglcontextlost');
    const contextRestored = listeners.get('webglcontextrestored');
    expect(contextLost).toBeTypeOf('function');
    expect(contextRestored).toBeTypeOf('function');

    contextLost!(new Event('webglcontextlost'));
    expect(host.isContextLost()).toBe(true);
    contextRestored!(new Event('webglcontextrestored'));

    expect(canvas.getContext).toHaveBeenCalledTimes(2);
    expect(module.ccall).toHaveBeenNthCalledWith(
      2,
      'reinit_gl',
      'number',
      ['number', 'number'],
      [960, 600],
    );
    expect(host.isContextLost()).toBe(false);
    host.teardown();
  });

  it('releases the preview context when render-core initialization fails', async () => {
    const loseContext = vi.fn();
    const context = {
      getExtension: vi.fn(() => ({ loseContext })),
      isContextLost: vi.fn(() => false),
    } as unknown as WebGL2RenderingContext;
    const canvas = {
      width: 960,
      height: 600,
      getContext: vi.fn(() => context),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const module = createPreviewModule();
    module.ccall.mockReturnValue(-1);
    createModule.mockResolvedValue(module);
    installNativeVisibleHost();

    await expect(loadEditorRenderCoreForPreview(canvas)).rejects.toThrow(
      'init_gl returned -1 for workspace preview',
    );

    expect(loseContext).toHaveBeenCalledOnce();
    expect(canvas.removeEventListener).toHaveBeenCalledTimes(2);
  });
});

function installNativeVisibleHost(): void {
  releaseHost = installClientHost({
    navigation: {
      currentPath: () => '/',
      currentQuery: () => '',
      currentHash: () => '',
      replace: (_path: string) => {},
      push: () => undefined,
      back: () => undefined,
      forward: () => undefined,
      subscribe: () => () => undefined,
    },
    files: {
      save: async () => 'saved',
      pickFiles: async () => ({ status: 'cancelled' }),
    },
    renderer: {
      kind: 'native',
      createHost: () => {
        throw new Error('The visible native renderer must not serve previews.');
      },
    },
    detachedRenderer: {
      createSession(): never {
        throw new Error(
          'The candidate rasterizer must not serve workspace previews.',
        );
      },
    },
    configureViewport: () => () => undefined,
    sessionCarrier: { kind: 'cookie' as const },
  });
}

function createContext(): WebGL2RenderingContext {
  return {
    getExtension: vi.fn(() => ({ loseContext: vi.fn() })),
    isContextLost: vi.fn(() => false),
  } as unknown as WebGL2RenderingContext;
}

function createPreviewModule() {
  const heap = new Uint8Array(4_096);
  return {
    GL: {
      registerContext: vi.fn(() => 1),
      makeContextCurrent: vi.fn(),
    },
    ccall: vi.fn(() => 0),
    HEAPU8: heap,
    _malloc: vi.fn(() => 16),
    _free: vi.fn(),
    _apply_deltas: vi.fn(() => 0),
    _register_asset: vi.fn(),
    _register_font: vi.fn(),
    _unregister_font: vi.fn(),
    _export_node: vi.fn(),
    _export_region: vi.fn(),
    _export_step: vi.fn(),
    _export_status: vi.fn(),
    _export_cancel: vi.fn(),
    _export_take: vi.fn(),
    _export_take_len: vi.fn(),
    _export_node_pdf: vi.fn(),
    _export_node_pdf_begin: vi.fn(),
    _export_node_pdf_job_status: vi.fn(),
    _export_node_pdf_take: vi.fn(),
    _export_node_pdf_cancel: vi.fn(),
    _export_node_pdf_status: vi.fn(),
    _export_node_pdf_len: vi.fn(),
    _export_node_pdf_report: vi.fn(),
    _export_node_pdf_report_len: vi.fn(),
  };
}
