import { afterEach, expect, it, vi } from 'vitest';
import { warmEditor } from '@/features/tour/starter/warmEditor';

const { bootstrapBundledFonts, preloadRenderCoreModule, renderer } = vi.hoisted(
  () => ({
    bootstrapBundledFonts: vi.fn(async () => undefined),
    preloadRenderCoreModule: vi.fn(async () => undefined),
    renderer: { kind: 'wasm' },
  }),
);

vi.mock('@/platform', () => ({ getClientHost: () => ({ renderer }) }));
vi.mock('@/features/editor/core/fonts/bootstrapBundledFonts', () => ({
  bootstrapBundledFonts,
}));
vi.mock('@/features/editor/core/render-core/loadPreviewRenderCore', () => ({
  preloadRenderCoreModule,
}));
vi.mock('@repo/render-core/dist/render_core.wasm?url', () => ({
  default: 'https://example.test/render_core.wasm',
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('warms fonts and reads the entire render-core binary alongside the factory on web', async () => {
  renderer.kind = 'wasm';
  const arrayBuffer = vi.fn(async () => new ArrayBuffer(8));
  const fetchBinary = vi.fn(async () => ({ ok: true, arrayBuffer }));
  vi.stubGlobal('fetch', fetchBinary);

  warmEditor();

  expect(bootstrapBundledFonts).toHaveBeenCalledOnce();
  expect(preloadRenderCoreModule).toHaveBeenCalledOnce();
  expect(fetchBinary).toHaveBeenCalledWith(
    new URL('https://example.test/render_core.wasm'),
  );
  await vi.waitFor(() => expect(arrayBuffer).toHaveBeenCalledOnce());
});

it('warms only fonts on Metal', () => {
  renderer.kind = 'native';
  const fetchBinary = vi.fn();
  vi.stubGlobal('fetch', fetchBinary);

  warmEditor();

  expect(bootstrapBundledFonts).toHaveBeenCalledOnce();
  expect(preloadRenderCoreModule).not.toHaveBeenCalled();
  expect(fetchBinary).not.toHaveBeenCalled();
});
