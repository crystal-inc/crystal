import { vi } from 'vitest';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import {
  prepareCandidateRenderGeometryWithMetrics,
  type SceneRasterizerRequestV1,
  type SceneRasterizerV1,
} from '@repo/renderer';
import { decodeNativeSceneSnapshot } from '@repo/engine/serialization';
import { fitSceneSelection } from '../../../../../../../renderer/src/render-core/fitSceneSelection';
import type { FontResourceSource } from '@/features/detached-render/scene/editorFonts';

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
  const rasterize = vi.fn(async (input: unknown) => {
    const request = input as SceneRasterizerRequestV1;
    const graph = decodeNativeSceneSnapshot(request.materialization.snapshot);
    try {
      const geometry = prepareCandidateRenderGeometryWithMetrics(
        graph,
        fixedGlyphProvider,
      );
      if (!geometry.ok)
        return { ok: false as const, failures: [geometry.failure] };
      const fitted = request.framing
        ? fitSceneSelection(
            graph,
            request.selection?.rootIds ?? graph.getRootIds(),
            [...graph.getAllNodes().keys()],
            request.viewport,
            request.framing,
          )
        : undefined;
      if (fitted && !fitted.ok)
        return { ok: false as const, failures: [fitted.error] };
      const viewport = fitted?.viewport ?? request.viewport;
      return {
        ok: true as const,
        artifact: {
          sourceSnapshotHash: 'sha256:x',
          rootIds: [],
          pngBytes: TWO_BY_TWO_PNG,
          sha256: 'sha256:y',
          width: Math.ceil(viewport.width * viewport.scale),
          height: Math.ceil(viewport.height * viewport.scale),
          renderer: {} as never,
          diagnostics: [],
          degradations: [],
          ...(fitted ? { framing: fitted.framing } : {}),
        },
      };
    } finally {
      graph.destroy();
    }
  });
  const rasterizer: SceneRasterizerV1 = { rasterize, exportFile: noExport };
  return { rasterizer, rasterize };
}

/** A look's rasterizer double: it draws pictures and is never asked for a file. */
export const noExport: SceneRasterizerV1['exportFile'] = () =>
  Promise.reject(new Error('a look exports no file'));
