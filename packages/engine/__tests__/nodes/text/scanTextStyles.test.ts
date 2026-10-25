import { hexToRgba, solidFill } from '@repo/paint';
import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { createTestNode } from '../../../src/testing';
import { textSchema } from '../../../src/nodes/text/schema';
import type { BaseNode } from '../../../src/nodes/types';
import { scanTextStyles } from '../../../src/nodes/text/scanTextStyles';

// Mirror of the scanDocFonts test helpers — kept local so the smoke test reads
// without flipping files. `paragraphAttrs` lets a case set the enclosing align.
function makeTextFragment(
  runs: Array<{ text: string; marks?: Record<string, unknown> }>,
  paragraphAttrs?: Record<string, unknown>,
): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const pmRuns = runs.map((r) => {
    const marks = Object.entries(r.marks ?? {}).map(([name, value]) =>
      textSchema.marks[name]!.create({ value }),
    );
    return textSchema.text(r.text, marks);
  });
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(paragraphAttrs ?? null, pmRuns),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

function makeTextNode(
  runs: Array<{ text: string; marks?: Record<string, unknown> }>,
  paragraphAttrs?: Record<string, unknown>,
): BaseNode {
  const node = createTestNode('text');
  if (node.components.text) {
    node.components.text = { ...node.components.text, doc: makeTextFragment(runs, paragraphAttrs) };
  }
  return node;
}

function makeScene(nodes: BaseNode[]): { getAllNodes(): ReadonlyMap<string, BaseNode> } {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return { getAllNodes: () => map };
}

describe('scanTextStyles', () => {
  it('returns empty when no text nodes exist', () => {
    expect(scanTextStyles(makeScene([createTestNode('rect')]))).toEqual([]);
  });

  it('extracts a per-run sample with family/weight/size/color/charCount', () => {
    const node = makeTextNode([
      { text: 'hello', marks: { fontFamily: 'Roboto', fontWeight: 700, fontSize: 24, fills: [solidFill(hexToRgba('#ff0000'))] } },
    ]);
    const samples = scanTextStyles(makeScene([node]));
    expect(samples).toHaveLength(1);
    expect(samples[0]).toMatchObject({
      family: 'Roboto',
      weight: 700,
      size: 24,
      fills: [solidFill(hexToRgba('#ff0000'))],
      charCount: 5,
      textAlign: 'left',
    });
  });

  it('falls back to schema defaults when a run carries no marks', () => {
    const node = makeTextNode([{ text: 'abcd' }]);
    const samples = scanTextStyles(makeScene([node]));
    expect(samples[0]).toMatchObject({
      family: 'Inter', // DEFAULT_FONT_FAMILY
      weight: 400, // DEFAULT_FONT_WEIGHT
      size: 16, // DEFAULT_FONT_SIZE
      fills: node.components.fills?.fills,
      charCount: 4,
      lineHeight: null,
      letterSpacing: null,
      textCase: null,
    });
  });

  it('does NOT dedupe identical (family,weight) tuples across runs (unlike scanDocFonts)', () => {
    // Distinct fontSize marks keep ProseMirror from coalescing the two runs, so
    // the scan sees two runs sharing the same (family, weight) tuple. scanDocFonts
    // would dedupe that tuple to ONE entry; scanTextStyles keeps both samples.
    const node = makeTextNode([
      { text: 'a', marks: { fontFamily: 'Inter', fontWeight: 400, fontSize: 12 } },
      { text: 'b', marks: { fontFamily: 'Inter', fontWeight: 400, fontSize: 20 } },
    ]);
    const samples = scanTextStyles(makeScene([node]));
    expect(samples).toHaveLength(2);
    expect(samples.map((s) => ({ family: s.family, weight: s.weight, size: s.size }))).toEqual([
      { family: 'Inter', weight: 400, size: 12 },
      { family: 'Inter', weight: 400, size: 20 },
    ]);
  });

  it('inherits the enclosing paragraph alignment onto each run', () => {
    const node = makeTextNode([{ text: 'centered' }], { textAlign: 'center' });
    const samples = scanTextStyles(makeScene([node]));
    expect(samples[0]!.textAlign).toBe('center');
  });
});
