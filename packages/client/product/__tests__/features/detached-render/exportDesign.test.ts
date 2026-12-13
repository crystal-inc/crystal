import { describe, expect, it, vi } from 'vitest';
import {
  preflightSceneRasterizerRequest,
  type SceneRasterizerV1,
} from '@repo/renderer';
import { exportDesign } from '@/features/detached-render/exportDesign';
import { crystalPage } from '../agent/local/editor-requests/_fixtures';

const RED = 'fill="#ff0000"';

function job(body: string, rootId: string) {
  return {
    op: 'export' as const,
    documentId: 'doc-1',
    crystal: crystalPage(body),
    rootId,
    format: 'pdf' as const,
    scale: 2,
    contentsOnly: true,
  };
}

/** The realm's rasterizer double: admits the request as the renderer would, answers a file. */
function realm() {
  const exportFile = vi.fn<SceneRasterizerV1['exportFile']>(
    async (request, output) => {
      const admitted = preflightSceneRasterizerRequest(request);
      if (!admitted.ok) return { ok: false, failures: [admitted.error] };
      return {
        ok: true,
        file: {
          sourceSnapshotHash: admitted.value.snapshotHash,
          rootId: admitted.value.selection.rootIds[0]!,
          format: output.format,
          bytes: new Uint8Array([37, 80, 68, 70]),
          sha256: 'sha256:0',
          report: { outcomes: [] },
          renderer: {} as never,
          diagnostics: [],
          degradations: [],
        },
      };
    },
  );
  return {
    exportFile,
    realm: {
      rasterizer: {
        rasterize: () => Promise.reject(new Error('an export draws no look')),
        exportFile,
      },
      loadFonts: async () => ({ faces: [], missing: [] }),
      images: async () => undefined,
    },
  };
}

describe('exportDesign', () => {
  it('exports the one root, laid out in its page, at the requested scale and framing', async () => {
    const { exportFile, realm: owned } = realm();
    const result = await exportDesign(
      job(
        `    <Frame id="row" layout="row" gap={10} w={200} h={50}>
      <Rect id="a" w={20} h={20} ${RED} />
      <Rect id="b" w={20} h={20} ${RED} />
    </Frame>`,
        'b',
      ),
      owned,
    );

    expect(result).toMatchObject({ op: 'export', ok: true, format: 'pdf' });
    const [request, output] = exportFile.mock.calls[0]!;
    const admitted = preflightSceneRasterizerRequest(request);
    if (!admitted.ok) throw new Error(admitted.error.kind);
    expect(admitted.value.selection.rootIds).toEqual(['b']);
    // The page's layout comes along, so `b` lands where its row places it.
    expect(admitted.value.snapshot.rootIds).toEqual(['row']);
    expect(admitted.value.viewport).toMatchObject({
      scale: 2,
      contentsOnly: true,
    });
    expect(admitted.value.framing).toBeUndefined();
    expect(output).toEqual({ format: 'pdf' });
  });

  it('exports the rest of the root and names an element the renderer cannot take', async () => {
    const { realm: owned } = realm();
    const result = await exportDesign(
      job(
        `    <Frame id="email" w={200} h={120}>
      <Rect id="band" w={200} h={40} ${RED} />
      <Text id="broken" y={60} w={200} h={40}><span lineHeight={24}>Footer</span></Text>
    </Frame>`,
        'email',
      ),
      owned,
    );

    expect(result).toMatchObject({ op: 'export', ok: true });
    if (!result.ok) throw new Error(result.detail);
    expect(result.report.outcomes).toEqual([
      {
        kind: 'omitted',
        nodeId: 'broken',
        reason: expect.objectContaining({ code: 'unsupported-node' }),
      },
    ]);
  });

  it('fails naming the element when the root asked for cannot be drawn', async () => {
    const { realm: owned } = realm();
    const body = `    <Frame id="email" w={200} h={120}>
      <Frame id="footer" y={60} w={200} h={40}>
        <Text id="broken" w={200} h={40}><span lineHeight={24}>Footer</span></Text>
      </Frame>
    </Frame>`;

    expect(await exportDesign(job(body, 'broken'), owned)).toMatchObject({
      ok: false,
      reason: 'render-failed',
      detail: expect.stringMatching(/^Node "broken" cannot be rendered: /),
    });
    expect(await exportDesign(job(body, 'footer'), owned)).toMatchObject({
      ok: true,
      report: { outcomes: [expect.objectContaining({ nodeId: 'broken' })] },
    });
  });
});
