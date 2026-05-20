import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { textSchema } from '@repo/engine/nodes/text/schema';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { layoutTextDoc } from '../../../src/shapes/text/layout';

function makeFragment(): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, textSchema.text('Hello world')),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

describe('layoutTextDoc', () => {
  it('produces one line per paragraph for short single-line text', () => {
    const fragment = makeFragment();
    const layout = layoutTextDoc(fragment, {
      maxWidth: 1000,
      mode: 'auto-width',
      maxLines: null,
    });
    expect(layout.lines).toHaveLength(1);
    expect(layout.lines[0]!.runs[0]!.text).toBe('Hello world');
  });

  it('reports total width and height', () => {
    const fragment = makeFragment();
    const layout = layoutTextDoc(fragment, {
      maxWidth: 1000,
      mode: 'auto-width',
      maxLines: null,
    });
    expect(layout.width).toBeGreaterThan(0);
    expect(layout.height).toBeGreaterThan(0);
  });
});
