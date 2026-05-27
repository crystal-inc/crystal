import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { LoadMsdfFontOptions } from '@repo/renderer';

const { loadMsdfMock } = vi.hoisted(() => ({
  loadMsdfMock: vi.fn(),
}));

// The bootstrap delegates the entire Assets.load + registerMsdfFont dance to
// the renderer's `loadMsdfFontFromUrl` — so we only need to mock that one
// function and assert it's called with the correct (url, family, weight,
// italic) tuple per variant. This keeps apps/web from importing pixi.js
// directly while still verifying the bootstrap's contract.
vi.mock('@repo/renderer', () => ({
  loadMsdfFontFromUrl: loadMsdfMock,
}));

// Dynamic import inside each test — `bootstrapMsdfFonts` memoises its
// in-flight promise on module scope, so `vi.resetModules()` between tests
// is what keeps each spec's "first call" actually first.
async function loadFresh() {
  vi.resetModules();
  return (await import('@/features/editor/core/fonts/bootstrapMsdfFonts')).bootstrapMsdfFonts;
}

beforeEach(() => {
  loadMsdfMock.mockReset();
});

describe('bootstrapMsdfFonts', () => {
  it('loads ONLY the bundled Regular + Bold static MSDF variants — italic ships dynamic from variable TTF', async () => {
    loadMsdfMock.mockResolvedValue(undefined);
    const bootstrapMsdfFonts = await loadFresh();
    await bootstrapMsdfFonts();

    // 2 static atlases bundled; (400, italic) + (700, italic) are baked
    // dynamically by the SDF worker from the variable Italic TTF —
    // exercised in bootstrapCanvasKitFonts' integration test.
    expect(loadMsdfMock).toHaveBeenCalledTimes(2);

    const calls = loadMsdfMock.mock.calls.map(([opts]: [LoadMsdfFontOptions]) => ({
      family: opts.family,
      weight: opts.weight,
      italic: opts.italic,
    }));
    expect(calls).toContainEqual({ family: 'Inter', weight: 400, italic: false });
    expect(calls).toContainEqual({ family: 'Inter', weight: 700, italic: false });
    // Italic variants must NOT be static-loaded — they're registered as
    // Skia typefaces in bootstrapCanvasKitFonts and baked on first use.
    expect(calls).not.toContainEqual({ family: 'Inter', weight: 400, italic: true });
    expect(calls).not.toContainEqual({ family: 'Inter', weight: 700, italic: true });

    // Every call must receive a non-empty url (the Vite `?url` import resolves
    // to the asset path at build time; here mocked, but the bootstrap must
    // still pass it through).
    for (const [opts] of loadMsdfMock.mock.calls as [LoadMsdfFontOptions][][]) {
      expect(typeof opts.url).toBe('string');
      expect(opts.url.length).toBeGreaterThan(0);
    }
  });

  it('is idempotent — re-calling does not re-load', async () => {
    loadMsdfMock.mockResolvedValue(undefined);
    const bootstrapMsdfFonts = await loadFresh();
    await bootstrapMsdfFonts();
    await bootstrapMsdfFonts();
    expect(loadMsdfMock).toHaveBeenCalledTimes(2); // Not 4.
  });
});
