import { describe, expect, it, vi } from 'vitest';
import { buildTextDocFragment, createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';

const fontBootstrap = vi.hoisted(() => ({
  ensureDocumentFontsResident: vi.fn(async () => ({ scanned: [], failed: [] })),
  ensureFontLoaded: vi.fn(async () => undefined),
  ensureSubsetForCodepoint: vi.fn(async () => undefined),
}));

vi.mock('@/features/editor/core/fonts/bootstrapWebFonts', () => ({
  ensureDocumentFontsResident: fontBootstrap.ensureDocumentFontsResident,
  getSharedFontLoader: () => ({
    ensureFontLoaded: fontBootstrap.ensureFontLoaded,
    ensureSubsetForCodepoint: fontBootstrap.ensureSubsetForCodepoint,
  }),
}));

import { editorPreviewFontSource } from '@/features/workspace-preview/generation/previewFontSource';

describe('editorPreviewFontSource', () => {
  it('waits for non-eager unicode subsets used by the preview document', async () => {
    const sceneGraph = createStandaloneSceneGraph();
    sceneGraph.addNode(
      createNode('text', {
        transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
        text: {
          doc: buildTextDocFragment([
            {
              runs: [
                {
                  text: 'ا',
                  marks: [
                    {
                      type: 'fontFamily',
                      attrs: { value: 'Roboto', variableRef: null },
                    },
                  ],
                },
              ],
            },
          ]),
        },
      } as never),
    );

    await editorPreviewFontSource.ensureResident({ sceneGraph });

    expect(fontBootstrap.ensureDocumentFontsResident).toHaveBeenCalledOnce();
    expect(fontBootstrap.ensureSubsetForCodepoint).toHaveBeenCalledWith(
      'Roboto',
      400,
      false,
      0x0627,
    );
  });
});
