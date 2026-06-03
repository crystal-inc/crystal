import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { layoutTextDoc } from '@repo/renderer/shapes/text/layout';
import { makeLeafIntrinsic } from '@/features/editor/core/ai-layouts/measureLeafSize';

// Hermetic: the real text layout pipeline pulls in harfbuzz/measure deps we
// don't want in this unit test. Mock it to a fixed LayoutResult-shaped return
// so we only assert the measure WIRING (auto-width branch + option shape).
vi.mock('@repo/renderer/shapes/text/layout', () => ({
  layoutTextDoc: vi.fn(() => ({
    inlineSize: 222,
    blockSize: 30,
    lines: [],
    truncated: false,
    writingMode: 'horizontal-tb',
  })),
}));

const mockedLayoutTextDoc = vi.mocked(layoutTextDoc);

describe('makeLeafIntrinsic', () => {
  beforeEach(() => {
    mockedLayoutTextDoc.mockClear();
  });

  it('grows a hug text leaf to its measured layout size', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('text', { transform: { x: 0, y: 0, width: 120, height: 40 } });
    graph.addNode(node);

    const intrinsic = makeLeafIntrinsic(graph);
    // Mocked layout reports a WIDER content box than the stored transform —
    // the hug measure must report 222 (grown), not 120 (clipped).
    expect(intrinsic(node.id, 'hug')).toEqual({ w: 222, h: 30 });

    expect(mockedLayoutTextDoc).toHaveBeenCalledTimes(1);
    const [fragment, options] = mockedLayoutTextDoc.mock.calls[0]!;
    // SceneGraph re-hydrates the incoming temp fragment into its live Y.Doc on
    // addNode, so the measure must read the LIVE fragment off the graph — not
    // the pre-add node handle.
    expect(fragment).toBe(graph.getNode(node.id)!.components.text!.doc);
    // Auto-width intrinsic: size-to-content, no wrap, no truncation.
    expect(options.autoResize).toBe('auto-width');
    expect(options.textTruncation).toBe('none');
    expect(options.maxLines).toBeNull();
  });

  it('uses the transform size for a fixed text leaf (no re-measure)', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('text', { transform: { x: 0, y: 0, width: 120, height: 40 } });
    graph.addNode(node);

    const intrinsic = makeLeafIntrinsic(graph);
    expect(intrinsic(node.id, 'fixed')).toEqual({ w: 120, h: 40 });
    expect(mockedLayoutTextDoc).not.toHaveBeenCalled();
  });

  it("returns the node's transform size for a non-text leaf", () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 10, y: 20, width: 120, height: 80 } });
    graph.addNode(node);

    const intrinsic = makeLeafIntrinsic(graph);
    expect(intrinsic(node.id, 'hug')).toEqual({ w: 120, h: 80 });
    expect(mockedLayoutTextDoc).not.toHaveBeenCalled();
  });

  it('returns {w:0,h:0} for a missing node', () => {
    const graph = createStandaloneSceneGraph();
    const intrinsic = makeLeafIntrinsic(graph);
    expect(intrinsic('does-not-exist', 'hug')).toEqual({ w: 0, h: 0 });
  });
});
