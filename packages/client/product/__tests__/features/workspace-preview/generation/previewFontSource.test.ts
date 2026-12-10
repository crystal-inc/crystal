import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildTextDocFragment,
  createNode,
  scanDocFontUsages,
} from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { registerFont } from '@repo/renderer';

const fontBootstrap = vi.hoisted(() => ({
  ensureFontsResident: vi.fn(async () => ({ scanned: [], failed: [] })),
  ensureFontLoaded: vi.fn(async () => undefined),
  ensureSubsetForCodepoint: vi.fn(async () => undefined),
}));

vi.mock('@/features/editor/core/fonts/bootstrapWebFonts', () => ({
  ensureFontsResident: fontBootstrap.ensureFontsResident,
  getSharedFontLoader: () => ({
    ensureFontLoaded: fontBootstrap.ensureFontLoaded,
    ensureSubsetForCodepoint: fontBootstrap.ensureSubsetForCodepoint,
  }),
}));

import { editorPreviewFontSource } from '@/features/workspace-preview/generation/previewFontSource';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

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
                      attrs: { value: 'Roboto', tokenRef: null },
                    },
                  ],
                },
              ],
            },
          ]),
        },
      } as never),
    );

    await editorPreviewFontSource.ensureResident(scanDocFontUsages(sceneGraph));

    expect(fontBootstrap.ensureFontsResident).toHaveBeenCalledOnce();
    expect(fontBootstrap.ensureSubsetForCodepoint).toHaveBeenCalledWith(
      'Roboto',
      400,
      false,
      0x0627,
    );
  });

  it('settles cancellation before late residency can start subset loading', async () => {
    let release!: () => void;
    fontBootstrap.ensureFontsResident.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ scanned: [], failed: [] });
        }),
    );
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
                      attrs: { value: 'Roboto', tokenRef: null },
                    },
                  ],
                },
              ],
            },
          ]),
        },
      } as never),
    );
    const controller = new AbortController();
    const pending = editorPreviewFontSource.ensureResident(
      scanDocFontUsages(sceneGraph),
      { signal: controller.signal },
    );

    controller.abort();
    await expect(pending).rejects.toThrow(/aborted/);
    release();
    await Promise.resolve();

    expect(fontBootstrap.ensureSubsetForCodepoint).not.toHaveBeenCalled();
  });

  it('reads and observes the active canonical registry face while ignoring subsets', async () => {
    const fonts = { add: vi.fn(), delete: vi.fn() };
    vi.stubGlobal('document', { fonts });
    vi.stubGlobal(
      'FontFace',
      // A `function`, not an arrow: the registry calls it with `new`.
      vi.fn(function (family: string) {
        return {
          family,
          load: vi.fn(async function (this: unknown) {
            return this;
          }),
        };
      }),
    );
    const firstHash = await registerFont(
      'Identity Inter',
      new Uint8Array([1]).buffer,
      { weight: 400, axes: { wght: 400 } },
    );
    expect(
      editorPreviewFontSource.findCanonicalDigest('Identity Inter', 400, false),
    ).toBe(`sha256:${firstHash}`);

    // Geometry and preview requests must reuse this exact face on every edit.
    // A missing glyph can still require a deferred Unicode subset.
    const usage = {
      family: 'Identity Inter',
      weight: 400,
      italic: false,
      codepoints: [0x627],
    };
    await editorPreviewFontSource.ensureResident([usage]);
    expect(fontBootstrap.ensureFontsResident).not.toHaveBeenCalled();
    expect(fontBootstrap.ensureSubsetForCodepoint).toHaveBeenCalledWith(
      'Identity Inter',
      400,
      false,
      0x627,
    );

    const registered = vi.fn();
    const unsubscribe =
      editorPreviewFontSource.subscribeCanonicalRegistrations(registered);
    await registerFont('Identity Inter', new Uint8Array([2]).buffer, {
      weight: 400,
      axes: { wght: 400 },
    });
    await registerFont('Identity Inter', new Uint8Array([3]).buffer, {
      weight: 400,
      subsetTag: 'latin',
      unicodeRange: 'U+0000-00FF',
    });

    expect(registered).toHaveBeenCalledOnce();
    expect(registered).toHaveBeenCalledWith({
      family: 'Identity Inter',
      weight: 400,
      italic: false,
      digest: editorPreviewFontSource.findCanonicalDigest(
        'Identity Inter',
        400,
        false,
      ),
    });
    unsubscribe();
  });
});
