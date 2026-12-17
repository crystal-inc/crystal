import { expect, it } from 'vitest';
import { buildMarkStyle, textSchema } from '../../../src/nodes/text/schema';

it('builds an empty document and preserves paragraph and list attributes in PM JSON', () => {
  const paragraph = textSchema.nodes.paragraph!.create();
  const empty = textSchema.nodes.doc!.create(null, [paragraph]);
  empty.check();
  expect(empty.childCount).toBe(1);
  expect(empty.firstChild?.type.name).toBe('paragraph');
  expect(empty.firstChild?.attrs).toMatchObject({
    textAlign: 'left',
    paragraphSpacing: 0,
    paragraphIndent: 0,
  });

  const content = textSchema.nodes.paragraph!.create(
    { textAlign: 'left', paragraphSpacing: 12, paragraphIndent: 24 },
    [textSchema.text('List introduction')],
  );
  const defaultItem = textSchema.nodes.list_item!.create(null, [paragraph]);
  const item = textSchema.nodes.list_item!.create({ listSpacing: 8 }, [
    paragraph,
  ]);
  const bullet = textSchema.nodes.bullet_list!.create(null, [item]);
  const numbered = textSchema.nodes.ordered_list!.create(null, [defaultItem]);
  expect(defaultItem.attrs).toMatchObject({ listSpacing: 0, listStyle: null });
  expect(bullet.attrs.bulletStyle).toBe('dot');
  expect(numbered.attrs.order).toBe(1);
  const doc = textSchema.nodes.doc!.create(null, [content, bullet]);
  doc.check();
  expect(doc.childCount).toBe(2);
  expect(doc.child(0).type.name).toBe('paragraph');
  expect(doc.child(1).type.name).toBe('bullet_list');
  const json = doc.toJSON();
  expect(json.content[0].attrs.paragraphIndent).toBe(24);
  expect(json.content[1].content[0].attrs.listSpacing).toBe(8);
  const restored = textSchema.nodeFromJSON(json);
  expect(restored.child(0).attrs.paragraphIndent).toBe(24);
  expect(restored.child(1).firstChild?.attrs.listSpacing).toBe(8);
});

it('gives every mark its canonical default and emits a valid editable DOM span', () => {
  const defaults = {
    fontSize: 16,
    fontFamily: 'Inter',
    fontWeight: 400,
    fontStyle: 'normal',
    fills: [],
    lineHeight: { unit: 'auto' },
    letterSpacing: { unit: 'percent', value: 0 },
    textDecoration: 'none',
    textCase: 'none',
    textDecorationStyle: null,
    textDecorationOffset: null,
    textDecorationThickness: null,
    textDecorationColor: null,
    textDecorationSkipInk: null,
    hyperlink: null,
  };
  for (const [name, value] of Object.entries(defaults)) {
    const spec = textSchema.marks[name]!;
    const mark = spec.create();
    expect(mark.attrs.value, name).toEqual(value);
    expect(mark.attrs.tokenRef, name).toBeNull();
    const output = spec.spec.toDOM!(mark, true);
    expect(Array.isArray(output), name).toBe(true);
    expect(Array.isArray(output) ? output[0] : null, name).toBe('span');
  }
  expect(textSchema.marks.textTransform).toBeUndefined();
});

it('carries authored line and letter measures, Token refs and links through the text schema', () => {
  const authored = [
    textSchema.marks.lineHeight!.create({ value: { unit: 'px', value: 24 } }),
    textSchema.marks.lineHeight!.create({
      value: { unit: 'percent', value: 150 },
    }),
    textSchema.marks.letterSpacing!.create({ value: { unit: 'px', value: 5 } }),
    textSchema.marks.fontSize!.create({
      value: 24,
      tokenRef: 'var.headline.size',
    }),
    textSchema.marks.hyperlink!.create({
      value: { type: 'url', value: 'https://example.com' },
    }),
  ];
  const doc = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(
      null,
      authored.map((mark) => textSchema.text('x', [mark])),
    ),
  ]);
  const p = textSchema.nodeFromJSON(doc.toJSON()).firstChild!;
  const marks = Array.from(
    { length: p.childCount },
    (_, index) => p.child(index).marks[0]!,
  );
  expect(
    marks.map((mark) => [
      mark.type.name,
      mark.attrs.value,
      mark.attrs.tokenRef,
    ]),
  ).toEqual([
    ['lineHeight', { unit: 'px', value: 24 }, null],
    ['lineHeight', { unit: 'percent', value: 150 }, null],
    ['letterSpacing', { unit: 'px', value: 5 }, null],
    ['fontSize', 24, 'var.headline.size'],
    ['hyperlink', { type: 'url', value: 'https://example.com' }, null],
  ]);
});

function editableSpan(name: string, value: unknown): unknown {
  const spec = textSchema.marks[name]!;
  return spec.spec.toDOM!(spec.create({ value, tokenRef: null }), true);
}

it('serializes the exact editable font metrics, including quoted and escaped font family names', () => {
  expect(editableSpan('fontSize', 16)).toEqual([
    'span',
    { style: 'font-size:16px' },
    0,
  ]);
  expect(editableSpan('fontSize', 24)).toEqual([
    'span',
    { style: 'font-size:24px' },
    0,
  ]);
  expect(editableSpan('fontFamily', 'Inter')).toEqual([
    'span',
    { style: 'font-family:Inter' },
    0,
  ]);
  expect(editableSpan('fontFamily', 'sans-serif')).toEqual([
    'span',
    { style: 'font-family:sans-serif' },
    0,
  ]);
  expect(editableSpan('fontFamily', 'Roboto Mono')).toEqual([
    'span',
    { style: "font-family:'Roboto Mono'" },
    0,
  ]);
  expect(editableSpan('fontFamily', "O'Brien")).toEqual([
    'span',
    { style: "font-family:'O\\'Brien'" },
    0,
  ]);
  // A backslash would otherwise escape the closing quote, and a raw newline
  // would end the string: either lets the rest of the name add declarations.
  expect(editableSpan('fontFamily', "Evil\\';color:red")).toEqual([
    'span',
    { style: "font-family:'Evil\\\\\\';color:red'" },
    0,
  ]);
  expect(editableSpan('fontFamily', 'Evil\n;color:red')).toEqual([
    'span',
    { style: "font-family:'Evil\\a ;color:red'" },
    0,
  ]);
  expect(editableSpan('fontWeight', 400)).toEqual([
    'span',
    { style: 'font-weight:400' },
    0,
  ]);
  expect(editableSpan('fontWeight', 700)).toEqual([
    'span',
    { style: 'font-weight:700' },
    0,
  ]);
  expect(editableSpan('fontStyle', 'italic')).toEqual([
    'span',
    { style: 'font-style:italic' },
    0,
  ]);
});

it('preserves editable line-height and signed tracking unit semantics', () => {
  expect(editableSpan('lineHeight', { unit: 'auto' })).toEqual([
    'span',
    { style: 'line-height:1.2' },
    0,
  ]);
  expect(editableSpan('lineHeight', { unit: 'px', value: 24 })).toEqual([
    'span',
    { style: 'line-height:24px' },
    0,
  ]);
  expect(editableSpan('lineHeight', { unit: 'percent', value: 150 })).toEqual([
    'span',
    { style: 'line-height:1.5' },
    0,
  ]);
  expect(editableSpan('letterSpacing', { unit: 'px', value: 2 })).toEqual([
    'span',
    { style: 'letter-spacing:2px' },
    0,
  ]);
  expect(editableSpan('letterSpacing', { unit: 'px', value: -1 })).toEqual([
    'span',
    { style: 'letter-spacing:-1px' },
    0,
  ]);
  expect(editableSpan('letterSpacing', { unit: 'percent', value: 5 })).toEqual([
    'span',
    { style: 'letter-spacing:0.05em' },
    0,
  ]);
  expect(editableSpan('letterSpacing', { unit: 'px', value: 0 })).toEqual([
    'span',
    0,
  ]);
});

it('only applies metric-relevant text transformations to the invisible editable', () => {
  expect(editableSpan('textCase', 'upper')).toEqual([
    'span',
    { style: 'text-transform:uppercase' },
    0,
  ]);
  expect(editableSpan('textCase', 'lower')).toEqual([
    'span',
    { style: 'text-transform:lowercase' },
    0,
  ]);
  expect(editableSpan('textCase', 'title')).toEqual([
    'span',
    { style: 'text-transform:capitalize' },
    0,
  ]);
  expect(editableSpan('textCase', 'none')).toEqual(['span', 0]);
  expect(editableSpan('textCase', 'small-caps')).toEqual(['span', 0]);
  expect(editableSpan('fontStyle', 'normal')).toEqual(['span', 0]);
  expect(editableSpan('fills', [])).toEqual(['span', 0]);
  expect(editableSpan('textDecoration', 'underline')).toEqual(['span', 0]);
  expect(
    editableSpan('hyperlink', { type: 'url', value: 'https://example.com' }),
  ).toEqual(['span', 0]);
});

it('rejects invalid raw font metrics and unknown marks instead of emitting CSS', () => {
  expect(buildMarkStyle('fontSize', 0)).toBeNull();
  expect(buildMarkStyle('fontSize', -5)).toBeNull();
  expect(buildMarkStyle('fontSize', 'large')).toBeNull();
  expect(buildMarkStyle('fontFamily', '')).toBeNull();
  expect(buildMarkStyle('newFeatureMark', 'whatever')).toBeNull();
});

function editableParagraph(attrs: Record<string, unknown>): unknown {
  const spec = textSchema.nodes.paragraph!;
  return spec.spec.toDOM!(spec.create(attrs));
}

it('keeps the quantization shim aligned to the authored paragraph edge or center', () => {
  expect(editableParagraph({})).toEqual([
    'p',
    { style: 'margin:0;width:calc(100% + 0.015625px);margin-left:0px' },
    0,
  ]);
  expect(editableParagraph({ textAlign: 'center' })).toEqual([
    'p',
    {
      style:
        'margin:0;text-align:center;width:calc(100% + 0.015625px);margin-left:-0.0078125px',
    },
    0,
  ]);
});

it('keeps one-axis and combined indentation and spacing in editable paragraph CSS', () => {
  expect(editableParagraph({ paragraphIndent: 24 })).toEqual([
    'p',
    {
      style:
        'margin:0;text-indent:24px;width:calc(100% + 0.015625px);margin-left:0px',
    },
    0,
  ]);
  expect(editableParagraph({ paragraphSpacing: 16 })).toEqual([
    'p',
    {
      style:
        'margin:0;margin-top:16px;width:calc(100% + 0.015625px);margin-left:0px',
    },
    0,
  ]);
  expect(
    editableParagraph({
      textAlign: 'justify',
      paragraphIndent: 12,
      paragraphSpacing: 8,
    }),
  ).toEqual([
    'p',
    { style: 'margin:0;text-align:justify;text-indent:12px;margin-top:8px' },
    0,
  ]);
});
