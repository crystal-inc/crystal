import { describe, expect, it } from 'vitest';
import {
  documentEquals,
  emptyDocument,
  withNode,
} from '../../src/model/document';
import type {
  CrystalAttrValue,
  CrystalDocument,
  CrystalTextDoc,
} from '../../src/model/types';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';
import { canonicalizeTextDoc } from '../../src/text/richText';

const fragment = { pageId: 'p', parentId: null };
const box = 'x={0} y={0} w={10} h={10}';

function read(text: string, mode: 'strict' | 'lenient' = 'strict') {
  return parse(text, { mode, dialect: 'agent', fragment });
}

/** Each paragraph's stored spacing, in document order (descending into lists). */
function spacings(doc: CrystalDocument, id = 't'): number[] {
  const out: number[] = [];
  const visit = (node: {
    type: string;
    attrs?: { paragraphSpacing?: number };
    content?: unknown[];
  }): void => {
    if (node.type === 'paragraph') out.push(node.attrs!.paragraphSpacing!);
    for (const child of node.content ?? []) visit(child as never);
  };
  visit(doc.nodes.get(id)!.text as never);
  return out;
}

function paragraphsDoc(values: readonly number[]): CrystalTextDoc {
  return canonicalizeTextDoc({
    type: 'doc',
    content: values.map((paragraphSpacing, index) => ({
      type: 'paragraph',
      attrs: { paragraphSpacing },
      content: [{ type: 'text', text: `p${index}` }],
    })),
  });
}

function textDocument(
  text: CrystalTextDoc,
  attrs: Record<string, CrystalAttrValue> = {},
): CrystalDocument {
  return withNode(
    { ...emptyDocument(), pages: [{ id: 'p', name: 'P' }] },
    {
      id: 't',
      type: 'text',
      pageId: 'p',
      parentId: null,
      attrs: { name: 'Text', x: 0, y: 0, w: 10, h: 10, ...attrs },
      text,
    },
  );
}

const agentPrint = (doc: CrystalDocument) =>
  print(doc, { agentSyntax: 'css', inlineReferences: true });

function roundTrips(doc: CrystalDocument): string {
  const text = agentPrint(doc);
  const result = parse(text, { mode: 'strict', dialect: 'agent' });
  expect(result.diagnostics).toEqual([]);
  expect(documentEquals(result.doc, doc)).toBe(true);
  return text;
}

describe('agent dialect: paragraph spacing on a Text', () => {
  it('gives the Text value to every paragraph that states none', () => {
    const result = read(
      `<Text id="t" ${box} paragraphSpacing={12}><p>A</p><p>B</p><ul><li>C</li></ul><p spacing={4}>D</p></Text>`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(spacings(result.doc)).toEqual([12, 12, 12, 4]);
  });

  it('reads "px" and keeps it on the only paragraph of a one-line or empty Text', () => {
    expect(
      spacings(
        read(`<Text id="t" ${box} paragraphSpacing='16px'>A</Text>`).doc,
      ),
    ).toEqual([16]);
    expect(
      spacings(read(`<Text id="t" ${box} paragraphSpacing={16}></Text>`).doc),
    ).toEqual([16]);
  });

  it('refuses a value it cannot read, and a Text with no content', () => {
    for (const value of ['{-4}', "'wide'", "'{space.md}'"]) {
      const result = read(
        `<Text id="t" ${box} paragraphSpacing=${value}>A</Text>`,
        'lenient',
      );
      expect(result.diagnostics).toMatchObject([
        { code: 'invalid-attr', attr: 'paragraphSpacing' },
      ]);
      expect(spacings(result.doc)).toEqual([0]);
    }
    expect(
      read(`<Text id="t" ${box} paragraphSpacing={8} />`, 'lenient')
        .diagnostics,
    ).toMatchObject([{ code: 'invalid-attr', attr: 'paragraphSpacing' }]);
  });

  it('is not v1: the canonical reader refuses it', () => {
    const result = parse(
      `<Text id="t" ${box} paragraphSpacing={12}><p>A</p><p>B</p></Text>`,
      { mode: 'lenient', fragment },
    );
    expect(result.diagnostics).toMatchObject([
      { code: 'unknown-attr', attr: 'paragraphSpacing' },
    ]);
    expect(spacings(result.doc)).toEqual([0, 0]);
  });

  it('prints one value when every painted paragraph shares it', () => {
    const text = roundTrips(textDocument(paragraphsDoc([12, 12, 12])));
    expect(text).toContain('paragraphSpacing={12}');
    expect(text).toContain('<p>p0</p><p>p1</p><p>p2</p>');
  });

  it('states the first paragraph only where its unpainted value differs', () => {
    const text = roundTrips(textDocument(paragraphsDoc([0, 12, 12])));
    expect(text).toContain('paragraphSpacing={12}');
    expect(text).toContain('<p spacing={0}>p0</p><p>p1</p><p>p2</p>');
  });

  it('prints per paragraph, as v1, when the painted gaps differ', () => {
    const text = roundTrips(textDocument(paragraphsDoc([12, 12, 8])));
    expect(text).not.toContain('paragraphSpacing=');
    expect(text).toContain(
      '<p spacing={12}>p0</p><p spacing={12}>p1</p><p spacing={8}>p2</p>',
    );
  });

  it('lifts the one value of a single paragraph, and nothing when all are 0', () => {
    expect(roundTrips(textDocument(paragraphsDoc([20])))).toContain(
      'paragraphSpacing={20}>p0</Text>',
    );
    expect(roundTrips(textDocument(paragraphsDoc([0, 0])))).not.toContain(
      'paragraphSpacing',
    );
  });

  it('leaves a Text whose paragraph spacing is bound as it is', () => {
    const doc = textDocument(paragraphsDoc([12, 12]), {
      bind: { 'text:paragraphSpacing': { source: '{space.para}' } },
    });
    expect(print(doc, { agentSyntax: 'css' })).not.toContain(
      'paragraphSpacing=',
    );
  });

  it('is the Text own beside a style that sets no paragraph spacing, and refused beside one that does', () => {
    const styles = `<Tokens id="s" name="S">
type.plain: typography = {"parts":{"fontFamily":"Inter","fontSize":"16","fontWeight":"400","lineHeight":"24","letterSpacing":"0"}}
type.spaced: typography = {"parts":{"fontFamily":"Inter","fontSize":"16","fontWeight":"400","lineHeight":"24","letterSpacing":"0","paragraphSpacing":"8"}}
</Tokens>`;
    const styled = (style: string) =>
      parse(
        `<Crystal version="1">\n${styles}\n<Page id="p" name="P">\n<Text id="t" ${box} typography="${style}" paragraphSpacing={12}><p>A</p><p>B</p></Text>\n</Page>\n</Crystal>`,
        { mode: 'lenient', dialect: 'agent' },
      );

    const plain = styled('{type.plain}');
    expect(plain.diagnostics).toEqual([]);
    expect(spacings(plain.doc)).toEqual([12, 12]);
    const view = print(plain.doc, {
      agentSyntax: 'css',
      inlineReferences: true,
    });
    expect(view).toContain('paragraphSpacing={12}');
    expect(view).toContain('<p>A</p><p>B</p>');

    const spaced = styled('{type.spaced}');
    expect(spaced.diagnostics).toMatchObject([
      { code: 'invalid-attr', attr: 'paragraphSpacing', nodeId: 't' },
    ]);
    expect(spacings(spaced.doc)).toEqual([8, 8]);
    expect(
      print(spaced.doc, { agentSyntax: 'css', inlineReferences: true }),
    ).not.toContain('paragraphSpacing=');
  });

  it('keeps the canonical print v1', () => {
    const text = print(textDocument(paragraphsDoc([12, 12])));
    expect(text).not.toContain('paragraphSpacing');
    expect(text).toContain('<p spacing={12}>p0</p><p spacing={12}>p1</p>');
  });
});
