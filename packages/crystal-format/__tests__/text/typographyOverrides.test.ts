import { describe, expect, it } from 'vitest';
import type { CrystalDocument } from '../../src/model/types';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

const TOKENS = `<Tokens id="s" name="S">
type.body: typography = {"parts":{"fontFamily":"Inter","fontSize":"16","fontWeight":"400","lineHeight":"24","letterSpacing":"0"}}
</Tokens>`;

function document(text: string, dialect?: 'agent') {
  return parse(
    `<Crystal version="1">\n${TOKENS}\n<Page id="p" name="P">\n${text}\n</Page>\n</Crystal>`,
    { mode: 'lenient', ...(dialect ? { dialect } : {}) },
  );
}

function marks(doc: CrystalDocument, id: string, type: string): unknown[] {
  const values: unknown[] = [];
  const visit = (node: {
    type: string;
    content?: unknown[];
    marks?: { type: string; attrs: { value: unknown; tokenRef: unknown } }[];
  }): void => {
    if (node.type === 'text')
      values.push(node.marks?.find((mark) => mark.type === type)?.attrs.value);
    for (const child of node.content ?? []) visit(child as never);
  };
  visit(doc.nodes.get(id)!.text as never);
  return values;
}

const box = 'x={0} y={0} w={200} h={24}';

describe('a plain value beside a Text style overrides that one property', () => {
  it.each([
    ['v1', `size={14}`, 'fontSize', 14, 'size 14 overrides {type.body}'],
    [
      'v1',
      `weight={600}`,
      'fontWeight',
      600,
      'weight 600 overrides {type.body}',
    ],
    ['agent', `size='14px'`, 'fontSize', 14, 'size 14 overrides {type.body}'],
    [
      'agent',
      `lineHeight='20px'`,
      'lineHeight',
      { unit: 'px', value: 20 },
      'lineHeight 20px overrides {type.body}',
    ],
  ] as const)(
    '%s %s: the style keeps the other fields',
    (dialect, written, field, value, message) => {
      const result = document(
        `<Text id="t" ${box} typography="{type.body}" ${written}>Hello there</Text>`,
        dialect === 'agent' ? 'agent' : undefined,
      );
      expect(result.diagnostics).toEqual([]);
      const bind = result.doc.nodes.get('t')!.attrs.bind as Record<
        string,
        unknown
      >;
      // The overridden field no longer follows the style; every other one does.
      expect(bind[`text:${field}`]).toBeUndefined();
      expect(Object.keys(bind).sort()).toEqual(
        [
          'text:fontFamily',
          'text:fontSize',
          'text:fontWeight',
          'text:letterSpacing',
          'text:lineHeight',
        ].filter((key) => key !== `text:${field}`),
      );
      expect(bind['text:fontFamily']).toEqual({
        source: '{type.body}',
        subField: 'fontFamily',
      });
      expect(marks(result.doc, 't', field)).toEqual([value]);
      expect(result.detached).toEqual([
        expect.objectContaining({
          nodeId: 't',
          field,
          source: '{type.body}',
          message: expect.stringContaining(message),
        }),
      ]);
    },
  );

  it('overrides a Text whose style is stated as part bindings, as an edit reads it back', () => {
    const styled = document(
      `<Text id="t" ${box} typography="{type.body}">Hello</Text>`,
    ).doc;
    const bind = JSON.stringify(styled.nodes.get('t')!.attrs.bind);
    const result = parse(
      `<Text id="t" ${box} bind={${bind}} size={12}>Hello</Text>`,
      {
        mode: 'lenient',
        fragment: { pageId: 'p', parentId: null },
        sourceDocuments: [styled],
      },
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.doc.nodes.get('t')!.attrs.bind).not.toHaveProperty(
      'text:fontSize',
    );
    expect(marks(result.doc, 't', 'fontSize')).toEqual([12]);
    expect(result.detached).toMatchObject([{ attr: 'size', value: 12 }]);
  });

  it('prints the override and reads it back to the same document', () => {
    const doc = document(
      `<Text id="t" ${box} typography="{type.body}" size={14}>Hello</Text>`,
    ).doc;
    const again = parse(print(doc), { mode: 'strict' });
    expect(again.ok).toBe(true);
    expect(again.doc.nodes.get('t')).toEqual(doc.nodes.get('t'));
  });

  it('reads back beside its style in the agent view, and writes back as no change', () => {
    const doc = document(
      `<Text id="t" ${box} typography="{type.body}" size={14}>Hello</Text>`,
    ).doc;
    const view = print(doc, { inlineReferences: true });
    const line = view.split('\n').find((text) => text.includes('<Text'))!;
    expect(line).toContain('typography="{type.body}"');
    expect(line).toContain('size={14}');
    expect(line).not.toContain('bind=');
    const echoed = parse(line.trim(), {
      mode: 'lenient',
      fragment: { pageId: 'p', parentId: null },
      sourceDocuments: [doc],
    });
    expect(echoed.diagnostics).toEqual([]);
    expect(echoed.doc.nodes.get('t')).toEqual(doc.nodes.get('t'));
  });
});

it('sets a value the style defines no part for on every run, with no source to detach', () => {
  const result = document(
    `<Text id="t" ${box} typography="{type.body}" case="upper">Hello</Text>`,
  );
  expect(result.diagnostics).toEqual([]);
  expect(marks(result.doc, 't', 'textCase')).toEqual(['upper']);
  expect(result.detached).toMatchObject([
    { attr: 'case', field: 'textCase', source: null },
  ]);
});

describe("a run's own value inside a Text style overrides that property for the run", () => {
  it.each([
    ['<span weight={600}>', '</span>', 600],
    ['<b>', '</b>', 700],
  ] as const)(
    'keeps %s and unbinds only the weight from the style',
    (open, close, weight) => {
      const result = document(
        `<Text id="t" ${box} typography="{type.body}">Open ${open}file.fig${close} now</Text>`,
      );
      expect(result.diagnostics).toEqual([]);
      expect(marks(result.doc, 't', 'fontWeight')).toEqual([400, weight, 400]);
      expect(marks(result.doc, 't', 'fontSize')).toEqual([16, 16, 16]);
      const bind = result.doc.nodes.get('t')!.attrs.bind as Record<
        string,
        unknown
      >;
      expect(bind['text:fontWeight']).toBeUndefined();
      expect(bind['text:fontSize']).toEqual({
        source: '{type.body}',
        subField: 'fontSize',
      });
      expect(result.detached).toEqual([
        expect.objectContaining({
          attr: 'weight',
          value: weight,
          source: '{type.body}',
          scope: 'run',
        }),
      ]);
      // The agent view prints the run as written, beside the style, and reads back the same.
      const view = print(result.doc, { inlineReferences: true });
      const line = view.split('\n').find((text) => text.includes('<Text'))!;
      expect(line).toContain('typography="{type.body}"');
      expect(line).not.toContain('bind=');
      expect(line).toContain(
        `Open ${weight === 700 ? '<b>' : '<span weight={600}>'}file.fig`,
      );
      const echoed = parse(line.trim(), {
        mode: 'strict',
        fragment: { pageId: 'p', parentId: null },
        sourceDocuments: [result.doc],
      });
      expect(echoed.diagnostics).toEqual([]);
      expect(echoed.doc.nodes.get('t')).toEqual(result.doc.nodes.get('t'));
    },
  );

  it("keeps the style bound when a run restates the style's own value", () => {
    const result = document(
      `<Text id="t" ${box} typography="{type.body}">a <span weight={400}>b</span></Text>`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.detached).toBeUndefined();
    expect(result.doc.nodes.get('t')!.attrs.bind).toHaveProperty(
      'text:fontWeight',
    );
  });

  it("keeps a run's own value over a plain value on the whole Text", () => {
    const result = document(
      `<Text id="t" ${box} typography="{type.body}" size={14}>a <span size={20}>b</span></Text>`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(marks(result.doc, 't', 'fontSize')).toEqual([14, 20]);
  });

  it("keeps a run's own value over a plain value on a Text with no Token", () => {
    const result = document(
      `<Text id="t" ${box} weight={400}>a <b>b</b></Text>`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.detached).toBeUndefined();
    expect(marks(result.doc, 't', 'fontWeight')).toEqual([400, 700]);
  });
});

describe('a Token reference beside a Text style binds that one property', () => {
  const tokens = `<Tokens id="s" name="S">
type.body: typography = {"parts":{"fontFamily":"Inter","fontSize":"16","fontWeight":"400","lineHeight":"24","letterSpacing":"0"}}
weight.strong: fontWeight = "600"
</Tokens>`;
  it.each(['v1', 'agent'] as const)('%s', (dialect) => {
    const result = parse(
      `<Crystal version="1">\n${tokens}\n<Page id="p" name="P">\n<Text id="t" ${box} typography="{type.body}" weight="{weight.strong}">Hello</Text>\n</Page>\n</Crystal>`,
      { mode: 'strict', ...(dialect === 'agent' ? { dialect } : {}) },
    );
    expect(result.diagnostics).toEqual([]);
    const bind = result.doc.nodes.get('t')!.attrs.bind as Record<
      string,
      unknown
    >;
    expect(bind['text:fontWeight']).toEqual({ source: '{weight.strong}' });
    expect(bind['text:fontSize']).toEqual({
      source: '{type.body}',
      subField: 'fontSize',
    });
    const view = print(result.doc, { inlineReferences: true });
    const line = view.split('\n').find((text) => text.includes('<Text'))!;
    expect(line).toContain('typography="{type.body}"');
    expect(line).toContain('weight="{weight.strong}"');
    const echoed = parse(line.trim(), {
      mode: 'strict',
      fragment: { pageId: 'p', parentId: null },
      sourceDocuments: [result.doc],
    });
    expect(echoed.diagnostics).toEqual([]);
    expect(echoed.doc.nodes.get('t')).toEqual(result.doc.nodes.get('t'));
  });
});
