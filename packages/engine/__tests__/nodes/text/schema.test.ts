import { describe, it, expect } from 'vitest';
import { textSchema } from '../../../src/nodes/text/schema';

describe('textSchema', () => {
  it('has doc, paragraph, text node types', () => {
    expect(textSchema.nodes.doc).toBeDefined();
    expect(textSchema.nodes.paragraph).toBeDefined();
    expect(textSchema.nodes.text).toBeDefined();
  });

  it('paragraph has textAlign and paragraphSpacing attrs with defaults', () => {
    const p = textSchema.nodes.paragraph!.create();
    expect(p.attrs.textAlign).toBe('left');
    expect(p.attrs.paragraphSpacing).toBe(0);
  });

  it('doc accepts an empty paragraph', () => {
    const doc = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(),
    ]);
    expect(doc.childCount).toBe(1);
    expect(doc.firstChild?.type.name).toBe('paragraph');
  });
});

describe('textSchema lists', () => {
  it('has bullet_list, ordered_list, list_item node types', () => {
    expect(textSchema.nodes.bullet_list).toBeDefined();
    expect(textSchema.nodes.ordered_list).toBeDefined();
    expect(textSchema.nodes.list_item).toBeDefined();
  });

  it('bullet_list has bulletStyle attr with default "dot"', () => {
    const list = textSchema.nodes.bullet_list!.create();
    expect(list.attrs.bulletStyle).toBe('dot');
  });

  it('ordered_list has order attr with default 1', () => {
    const list = textSchema.nodes.ordered_list!.create();
    expect(list.attrs.order).toBe(1);
  });

  it('doc can hold paragraph + bullet_list mixed', () => {
    const doc = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(),
      textSchema.nodes.bullet_list!.create(null, [
        textSchema.nodes.list_item!.create(null, [
          textSchema.nodes.paragraph!.create(),
        ]),
      ]),
    ]);
    expect(doc.childCount).toBe(2);
    expect(doc.child(0).type.name).toBe('paragraph');
    expect(doc.child(1).type.name).toBe('bullet_list');
  });
});

describe('textSchema marks', () => {
  it.each([
    ['fontSize', 16],
    ['fontFamily', 'Inter'],
    ['fontWeight', 400],
    ['color', '#000000'],
    ['lineHeight', 'auto'],
    ['letterSpacing', 0],
    ['textDecoration', 'none'],
    ['textTransform', 'none'],
  ])('mark %s has default value %j and variableRef default null', (name, defaultValue) => {
    const mark = textSchema.marks[name]!.create();
    expect(mark.attrs.value).toBe(defaultValue);
    expect(mark.attrs.variableRef).toBeNull();
  });

  it('marks can carry variableRef', () => {
    const m = textSchema.marks.fontSize.create({ value: 24, variableRef: 'var.headline.size' });
    expect(m.attrs.value).toBe(24);
    expect(m.attrs.variableRef).toBe('var.headline.size');
  });

  it('every mark has toDOM so PM can render marked runs without throwing', () => {
    const markNames = [
      'fontSize', 'fontFamily', 'fontWeight', 'color',
      'lineHeight', 'letterSpacing', 'textDecoration', 'textTransform',
    ] as const;
    for (const name of markNames) {
      const spec = textSchema.marks[name];
      expect(spec, name).toBeDefined();
      expect(spec!.spec.toDOM, `${name}.spec.toDOM`).toBeTypeOf('function');
      // Sanity-call: must produce a valid DOMOutputSpec without throwing
      const mark = spec!.create({ value: 16, variableRef: null });
      const toDOM = spec!.spec.toDOM as (m: typeof mark, inline: boolean) => unknown;
      const result = toDOM(mark, true);
      expect(result, `${name} toDOM result`).toBeDefined();
      // The result should be the ['span', 0] tuple
      expect(Array.isArray(result), `${name} result is array`).toBe(true);
      expect((result as unknown[])[0], `${name} result[0]`).toBe('span');
    }
  });
});
