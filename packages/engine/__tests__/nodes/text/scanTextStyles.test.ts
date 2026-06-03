import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { createNode } from '../../../src/nodes/factory';
import { textSchema } from '../../../src/nodes/text/schema';
import type { BaseNode } from '../../../src/nodes/types';
import { scanTextStyles } from '../../../src/nodes/text/scanTextStyles';

function makeTextFragment(runs: Array<{ text: string; marks?: Record<string, unknown> }>): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const pmRuns = runs.map((r) => {
    const marks = Object.entries(r.marks ?? {}).map(([name, value]) => textSchema.marks[name]!.create({ value }));
    return textSchema.text(r.text, marks);
  });
  const docNode = textSchema.nodes.doc!.create(null, [textSchema.nodes.paragraph!.create(null, pmRuns)]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

function makeTextNode(runs: Array<{ text: string; marks?: Record<string, unknown> }>): BaseNode {
  const node = createNode('text');
  if (node.components.text) node.components.text = { ...node.components.text, doc: makeTextFragment(runs) };
  return node;
}

function makeScene(nodes: BaseNode[]): { getAllNodes(): ReadonlyMap<string, BaseNode> } {
  return { getAllNodes: () => new Map(nodes.map((n) => [n.id, n])) };
}

describe('scanTextStyles', () => {
  it('reads family/weight/size/color per run with charCount', () => {
    const node = makeTextNode([
      { text: 'Hello', marks: { fontFamily: 'Manrope', fontWeight: 700, fontSize: 28, color: '#7c3aed' } },
    ]);
    expect(scanTextStyles(makeScene([node]))).toEqual([
      {
        family: 'Manrope',
        weight: 700,
        size: 28,
        color: '#7C3AED',
        charCount: 5,
        textAlign: 'left',
        lineHeight: null,
        letterSpacing: null,
        textCase: null,
      },
    ]);
  });

  it('surfaces lineHeight / letterSpacing (tagged-unit) and textCase marks', () => {
    const node = makeTextNode([
      {
        text: 'Hi',
        marks: {
          lineHeight: { unit: 'px', value: 24 },
          letterSpacing: { unit: 'px', value: 2 },
          textCase: 'upper',
        },
      },
    ]);
    const [s] = scanTextStyles(makeScene([node]));
    expect(s).toMatchObject({
      lineHeight: { unit: 'px', value: 24 },
      letterSpacing: { unit: 'px', value: 2 },
      textCase: 'upper',
    });
  });

  it('absent marks fall back to engine font defaults + size 16 + null color', () => {
    const node = makeTextNode([{ text: 'hi' }]);
    const [s] = scanTextStyles(makeScene([node]));
    expect(s).toMatchObject({ family: 'Inter', weight: 400, size: 16, color: null, charCount: 2 });
  });

  it('ignores non-text nodes', () => {
    expect(scanTextStyles(makeScene([createNode('rect')]))).toEqual([]);
  });
});
