import { describe, it, expect } from 'vitest';
import { textSchema } from '../../../src/nodes/text/schema';

describe('textSchema', () => {
  it('has doc, paragraph, text node types', () => {
    expect(textSchema.nodes.doc).toBeDefined();
    expect(textSchema.nodes.paragraph).toBeDefined();
    expect(textSchema.nodes.text).toBeDefined();
  });

  it('paragraph has textAlign, paragraphSpacing, and paragraphIndent attrs with defaults', () => {
    const p = textSchema.nodes.paragraph!.create();
    expect(p.attrs.textAlign).toBe('left');
    expect(p.attrs.paragraphSpacing).toBe(0);
    expect(p.attrs.paragraphIndent).toBe(0);
  });

  it('paragraphIndent round-trips through PM JSON', () => {
    const p = textSchema.nodes.paragraph!.create({
      textAlign: 'left',
      paragraphSpacing: 12,
      paragraphIndent: 24,
    });
    const json = p.toJSON();
    expect(json.attrs?.paragraphIndent).toBe(24);
    const rehydrated = textSchema.nodeFromJSON(json);
    expect(rehydrated.attrs.paragraphIndent).toBe(24);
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

  it('list_item has listSpacing attr defaulting to 0 and listStyle defaulting to null', () => {
    const item = textSchema.nodes.list_item!.create(null, [
      textSchema.nodes.paragraph!.create(),
    ]);
    expect(item.attrs.listSpacing).toBe(0);
    expect(item.attrs.listStyle).toBeNull();
  });

  it('listSpacing round-trips through PM JSON', () => {
    const item = textSchema.nodes.list_item!.create({ listSpacing: 8 }, [
      textSchema.nodes.paragraph!.create(),
    ]);
    const json = item.toJSON();
    expect(json.attrs?.listSpacing).toBe(8);
    const rehydrated = textSchema.nodeFromJSON(json);
    expect(rehydrated.attrs.listSpacing).toBe(8);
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
    ['fontStyle', 'normal'],
    ['color', '#000000'],
    ['textDecoration', 'none'],
    ['textCase', 'none'],
    ['textDecorationStyle', null],
    ['textDecorationOffset', null],
    ['textDecorationThickness', null],
    ['textDecorationColor', null],
    ['textDecorationSkipInk', null],
    ['hyperlink', null],
  ])('mark %s has default value %j and variableRef default null', (name, defaultValue) => {
    const mark = textSchema.marks[name]!.create();
    expect(mark.attrs.value).toEqual(defaultValue);
    expect(mark.attrs.variableRef).toBeNull();
  });

  it('lineHeight defaults to { unit: "auto" } and accepts px / percent variants', () => {
    const autoMark = textSchema.marks.lineHeight.create();
    expect(autoMark.attrs.value).toEqual({ unit: 'auto' });

    const pxMark = textSchema.marks.lineHeight.create({
      value: { unit: 'px', value: 24 },
      variableRef: null,
    });
    expect(pxMark.attrs.value).toEqual({ unit: 'px', value: 24 });

    const percentMark = textSchema.marks.lineHeight.create({
      value: { unit: 'percent', value: 150 },
      variableRef: null,
    });
    expect(percentMark.attrs.value).toEqual({ unit: 'percent', value: 150 });
  });

  it('letterSpacing defaults to { unit: "px", value: 0 } and accepts percent variant', () => {
    const defaultMark = textSchema.marks.letterSpacing.create();
    expect(defaultMark.attrs.value).toEqual({ unit: 'px', value: 0 });

    const pctMark = textSchema.marks.letterSpacing.create({
      value: { unit: 'percent', value: 5 },
      variableRef: null,
    });
    expect(pctMark.attrs.value).toEqual({ unit: 'percent', value: 5 });
  });

  it('textTransform mark no longer exists (renamed to textCase)', () => {
    // Guard against accidental re-introduction of the old name. textCase is
    // the new run-level case-styling mark.
    expect(textSchema.marks.textTransform).toBeUndefined();
    expect(textSchema.marks.textCase).toBeDefined();
  });

  it('hyperlink mark carries url / node value through round-trip', () => {
    const m = textSchema.marks.hyperlink.create({
      value: { type: 'url', value: 'https://example.com' },
      variableRef: null,
    });
    expect(m.attrs.value).toEqual({ type: 'url', value: 'https://example.com' });
  });

  it('marks can carry variableRef', () => {
    const m = textSchema.marks.fontSize.create({ value: 24, variableRef: 'var.headline.size' });
    expect(m.attrs.value).toBe(24);
    expect(m.attrs.variableRef).toBe('var.headline.size');
  });

  it('every mark has toDOM so PM can render marked runs without throwing', () => {
    const markNames = [
      'fontSize', 'fontFamily', 'fontWeight', 'fontStyle', 'color',
      'lineHeight', 'letterSpacing', 'textDecoration', 'textCase',
      'textDecorationStyle', 'textDecorationOffset', 'textDecorationThickness',
      'textDecorationColor', 'textDecorationSkipInk', 'hyperlink',
    ] as const;
    for (const name of markNames) {
      const spec = textSchema.marks[name];
      expect(spec, name).toBeDefined();
      expect(spec!.spec.toDOM, `${name}.spec.toDOM`).toBeTypeOf('function');
      // Sanity-call: must produce a valid DOMOutputSpec without throwing
      const mark = spec!.create();
      const toDOM = spec!.spec.toDOM as (m: typeof mark, inline: boolean) => unknown;
      const result = toDOM(mark, true);
      expect(result, `${name} toDOM result`).toBeDefined();
      // The result should be the ['span', 0] tuple
      expect(Array.isArray(result), `${name} result is array`).toBe(true);
      expect((result as unknown[])[0], `${name} result[0]`).toBe('span');
    }
  });
});
