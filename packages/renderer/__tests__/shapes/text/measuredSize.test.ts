import { describe, it, expect } from 'vitest';
import { createNode, textSchema } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { TextShape } from '../../../src/shapes/text/TextShape';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import type { LayoutOptions } from '../../../src/shapes/text/types';

/**
 * Rehydrate a graph-attached text node's fragment with PM JSON. Mirrors the
 * helper in TextAutoResizeSystem.test — the node's `text.doc` is the canonical
 * Y.XmlFragment, so we clear + re-fill it in place.
 */
function writeContent(node: BaseNode, json: object): void {
  if (!('text' in node.components) || !node.components.text) {
    throw new Error('not a text node');
  }
  const frag = node.components.text.doc;
  while (frag.length > 0) frag.delete(0);
  prosemirrorJSONToYXmlFragment(textSchema, json, frag);
}

function makeMultiParagraphJSON(lines: string[]) {
  const docNode = textSchema.nodes.doc!.create(
    null,
    lines.map((line) =>
      textSchema.nodes.paragraph!.create(null, line ? [textSchema.text(line)] : []),
    ),
  );
  return docNode.toJSON();
}

/**
 * Minimal EngineContext stub — TextShape only touches `requestRender` (a no-op
 * here) during its dirty/observer wiring. No live renderer is needed because
 * `getMeasuredSize` reads the pure layout result.
 */
const makeContext = () => ({ requestRender: () => {} }) as never;

describe('TextShape.getMeasuredSize', () => {
  it('reports the laid-out content height for a fixed box that overflows', () => {
    // A small fixed box; three paragraphs of content overflow it vertically.
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 200, height: 20 },
    });
    node.components.text!.autoResize = 'fixed';
    writeContent(node, makeMultiParagraphJSON(['Line one', 'Line two', 'Line three']));

    const shape = new TextShape(node, makeContext());
    shape.init();

    const measured = shape.getMeasuredSize();

    // Compute the expected layout independently from the same pipeline.
    const opts: LayoutOptions = {
      boxWidth: 200,
      boxHeight: 20,
      autoResize: 'fixed',
      verticalAlign: 'top',
      textTruncation: 'none',
      maxLines: null,
    };
    const expected = layoutTextDoc(node.components.text!.doc, opts);

    // Height axis is deterministic (line-height = fontSize * 1.2, no glyph
    // measurement needed) — assert it matches the layout's blockSize.
    expect(measured.height).toBeCloseTo(expected.blockSize, 5);
    // Three lines at ~19.2px each is well past the 20px fixed box → overflow.
    expect(measured.height).toBeGreaterThan(20);

    shape.destroy();
  });

  it('reports zero before any layout (no content yet)', () => {
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 20 },
    });
    node.components.text!.autoResize = 'fixed';
    // Empty fragment: layout produces an empty-paragraph block, so destroy a
    // fresh shape before init to exercise the pre-layout branch.
    const shape = new TextShape(node, makeContext());
    expect(shape.getMeasuredSize()).toEqual({ width: 0, height: 0 });
    shape.destroy();
  });
});
