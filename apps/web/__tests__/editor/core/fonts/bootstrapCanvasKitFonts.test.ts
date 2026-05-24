import { describe, it, expect, vi, beforeEach } from 'vitest';

// Hoisted mocks — `vi.mock` calls are lifted to the top of the file, so any
// `vi.fn()` referenced inside the factory must be declared in `vi.hoisted`.
const { registerFontMock, preloadCanvasKitMock, bootstrapMsdfFontsMock } = vi.hoisted(() => ({
  registerFontMock: vi.fn().mockResolvedValue(undefined),
  preloadCanvasKitMock: vi.fn().mockResolvedValue(undefined),
  bootstrapMsdfFontsMock: vi.fn().mockResolvedValue(undefined),
}));

// The CanvasKit bootstrap delegates the actual binary fetch + Skia
// MakeTypefaceFromData dance to `@repo/renderer`. Stub the renderer surface
// it depends on so the test runs without a real CanvasKit instance.
vi.mock('@repo/renderer', async () => {
  const actual = await vi.importActual<typeof import('@repo/renderer')>('@repo/renderer');
  return {
    ...actual,
    registerFont: registerFontMock,
    preloadCanvasKit: preloadCanvasKitMock,
  };
});

// Stub the MSDF bootstrap module — assert that `bootstrapCanvasKitFonts`
// fires it as part of the boot sequence.
vi.mock('@/features/editor/core/fonts/bootstrapMsdfFonts', () => ({
  bootstrapMsdfFonts: bootstrapMsdfFontsMock,
}));

// Stub the SDF prewarm host — its real implementation calls `new Worker(...)`
// which is undefined in vitest's node environment for this unit project.
// The wiring itself is exercised by sdfPrewarmHost's own tests; here we only
// care that bootstrapCanvasKitFonts kicks off the MSDF chain correctly.
// `setSdfDocExtractor` is exposed on the same module and consumed by
// `bootstrapDocumentFonts` — stub it so the test runs without booting a doc.
vi.mock('@/features/editor/core/fonts/sdfPrewarmHost', () => ({
  initSdfPrewarmHost: vi.fn(),
  setSdfDocExtractor: vi.fn(),
}));

// Stub `fetch` for the bundled font URLs — the bootstrap fetches each TTF
// then hands the ArrayBuffer to the mocked `registerFont`.
global.fetch = vi.fn(() =>
  Promise.resolve({
    ok: true,
    status: 200,
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
  } as unknown as Response),
);

// Dynamic import — `bootstrapCanvasKitFonts` memoises its in-flight promise
// on module scope, so `vi.resetModules()` between tests is what makes each
// spec's "first call" actually first.
async function loadFresh() {
  vi.resetModules();
  return (await import('@/features/editor/core/fonts/bootstrapCanvasKitFonts')).bootstrapCanvasKitFonts;
}

beforeEach(() => {
  registerFontMock.mockReset().mockResolvedValue(undefined);
  preloadCanvasKitMock.mockReset().mockResolvedValue(undefined);
  bootstrapMsdfFontsMock.mockReset().mockResolvedValue(undefined);
  (global.fetch as ReturnType<typeof vi.fn>).mockClear();
});

describe('bootstrapCanvasKitFonts integration with MSDF bootstrap', () => {
  it('triggers bootstrapMsdfFonts as part of bootstrap (fire-and-forget, non-blocking)', async () => {
    const bootstrapCanvasKitFonts = await loadFresh();
    await bootstrapCanvasKitFonts();
    expect(bootstrapMsdfFontsMock).toHaveBeenCalled();
  });

  it('does not let a rejected MSDF bootstrap block CanvasKit bootstrap resolution', async () => {
    bootstrapMsdfFontsMock.mockRejectedValueOnce(new Error('msdf fetch failed'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bootstrapCanvasKitFonts = await loadFresh();

    // Must resolve (not reject) — MSDF failure is non-fatal.
    await expect(bootstrapCanvasKitFonts()).resolves.toBeUndefined();
    // Give the unhandled `.catch` handler a tick to fire.
    await new Promise((r) => setTimeout(r, 0));
    expect(bootstrapMsdfFontsMock).toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});
