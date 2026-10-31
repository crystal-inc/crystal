import { vi } from 'vitest';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import type { SceneRasterizerV1 } from '@repo/renderer';
import type { FontResourceSource } from '@/features/agent/local/editor-requests/localEditorFonts';

/** A `.crystal` document with one page holding `body`. */
export function crystalPage(body: string, pageId = 'p1'): string {
  return `<Crystal version="1">\n  <Page id="${pageId}" name="Home">\n${body}\n  </Page>\n</Crystal>`;
}

/** Every text measures 10 px per character, one 20 px line. */
export const fixedGlyphProvider: TextLayoutMetricsProvider = {
  internFont: () => 1,
  measureText: (request) => ({
    revision: request.revision,
    logicalSize: { width: 50, height: 20 },
    firstLine: { blockSize: 20, baselineFromTop: 16 },
  }),
};

/** No face is resident: every font resolves to nothing. */
export const noFonts: FontResourceSource = {
  ensureResident: async () => {},
  faces: () => [],
  fallbacks: () => [],
};

/** A 2 × 2 transparent PNG. */
export const TWO_BY_TWO_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0,
  0, 0, 2, 8, 6, 0, 0, 0, 114, 182, 13, 36, 0, 0, 0, 27, 73, 68, 65, 84, 120,
  94, 99, 248, 175, 160, 240, 95, 225, 78, 194, 127, 6, 133, 132, 255, 255, 255,
  63, 80, 248, 15, 0, 83, 73, 10, 22, 221, 118, 230, 79, 0, 0, 0, 0, 73, 69, 78,
  68, 174, 66, 96, 130,
]);

export function fakeRasterizer() {
  const rasterize = vi.fn(async (_request: unknown) => ({
    ok: true as const,
    artifact: {
      sourceSnapshotHash: 'sha256:x',
      rootIds: [],
      pngBytes: TWO_BY_TWO_PNG,
      sha256: 'sha256:y',
      width: 2,
      height: 2,
      renderer: {} as never,
      diagnostics: [],
      degradations: [],
    },
  }));
  const rasterizer: SceneRasterizerV1 = { rasterize };
  return { rasterizer, rasterize };
}
