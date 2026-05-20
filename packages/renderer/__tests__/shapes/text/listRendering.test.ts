import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes/text/schema';
import { layoutTextDoc } from '../../../src/shapes/text/layout';

describe('layoutTextDoc with lists', () => {
  it('attaches a bullet prefix to list_item lines', () => {
    const ydoc = new Y.Doc();
    const fragment = ydoc.get('t', Y.XmlFragment);
    const docNode = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.bullet_list!.create(null, [
        textSchema.nodes.list_item!.create(null, [
          textSchema.nodes.paragraph!.create(null, textSchema.text('Item one')),
        ]),
      ]),
    ]);
    prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);

    const layout = layoutTextDoc(fragment, { maxWidth: 1000, mode: 'auto-width', maxLines: null });
    expect(layout.lines[0]!.listPrefix?.glyph).toBe('•');
  });

  it('attaches numbered prefix to ordered_list items', () => {
    const ydoc = new Y.Doc();
    const fragment = ydoc.get('t', Y.XmlFragment);
    const docNode = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.ordered_list!.create(null, [
        textSchema.nodes.list_item!.create(null, [textSchema.nodes.paragraph!.create(null, textSchema.text('first'))]),
        textSchema.nodes.list_item!.create(null, [textSchema.nodes.paragraph!.create(null, textSchema.text('second'))]),
      ]),
    ]);
    prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);

    const layout = layoutTextDoc(fragment, { maxWidth: 1000, mode: 'auto-width', maxLines: null });
    expect(layout.lines[0]!.listPrefix?.glyph).toBe('1.');
    expect(layout.lines[1]!.listPrefix?.glyph).toBe('2.');
  });
});
