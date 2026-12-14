import { describe, expect, it } from 'vitest';
import { textSchema } from '../../../src/nodes/text/schema';
import { firstParagraphPos } from '../../../src/nodes/text/paragraphSpacing';

const { nodes } = textSchema;
const paragraph = (text: string, paragraphSpacing = 12) =>
  nodes.paragraph!.create({ paragraphSpacing }, [textSchema.text(text)]);

describe('firstParagraphPos: the paragraph whose spacing is never painted', () => {
  it('is the first top-level paragraph', () => {
    const doc = nodes.doc!.create(null, [paragraph('A'), paragraph('B')]);
    expect(firstParagraphPos(doc)).toBe(0);
    expect(doc.nodeAt(0)!.textContent).toBe('A');
  });

  it('descends into a leading list, as the painters count paragraphs', () => {
    const list = nodes.bullet_list!.create(null, [
      nodes.list_item!.create(null, [paragraph('item')]),
    ]);
    const doc = nodes.doc!.create(null, [list, paragraph('after')]);
    const pos = firstParagraphPos(doc)!;
    expect(doc.nodeAt(pos)!.type.name).toBe('paragraph');
    expect(doc.nodeAt(pos)!.textContent).toBe('item');
  });
});
