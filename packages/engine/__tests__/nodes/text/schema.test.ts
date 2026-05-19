import { describe, it, expect } from 'vitest';
import { textSchema } from '../../../src/nodes/text/schema';

describe('textSchema', () => {
  it('has doc, paragraph, text node types', () => {
    expect(textSchema.nodes.doc).toBeDefined();
    expect(textSchema.nodes.paragraph).toBeDefined();
    expect(textSchema.nodes.text).toBeDefined();
  });

  it('paragraph has textAlign and paragraphSpacing attrs with defaults', () => {
    const p = textSchema.nodes.paragraph.create();
    expect(p.attrs.textAlign).toBe('left');
    expect(p.attrs.paragraphSpacing).toBe(0);
  });

  it('doc accepts an empty paragraph', () => {
    const doc = textSchema.nodes.doc.create(null, [
      textSchema.nodes.paragraph.create(),
    ]);
    expect(doc.childCount).toBe(1);
    expect(doc.firstChild?.type.name).toBe('paragraph');
  });
});
