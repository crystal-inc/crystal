/**
 * `flattenTextDoc` is the ONE place the render-core boundary turns a text
 * node's ProseMirror document into wire paragraphs — and it is shared: paint
 * reaches it through `collectNodeSections`, geometry through
 * `createTextLayoutMetricsRequest`. That sharing is what these tests are about.
 *
 * Empty paragraphs must carry one zero-length styled run so geometry and paint
 * derive the same line box from the shared wire payload.
 */
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildTextDocFragment } from '@repo/engine/nodes';
import { flattenTextDoc } from '../../../src/render-core/readback/flattenTextDoc';
import {
  makeFragmentFromParagraphs,
  makeFragmentFromPlainText,
} from '../../shapes/text/_fixtures';

const CONTAINER = {
  autoResize: 'auto-both' as const,
  verticalAlign: 'top' as const,
  textTruncation: 'none' as const,
  maxLines: null,
};

function interner(): (
  family: string,
  weight: number,
  italic: boolean,
) => number {
  const ids = new Map<string, number>();
  return (family, weight, italic) => {
    const key = `${family}|${weight}|${italic}`;
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key)!;
  };
}

describe('flattenTextDoc — the empty paragraph', () => {
  it('resolves unmarked defaults, rich range fills, and explicitly empty fills', () => {
    const defaults = [{ referenceId: 'base', visible: true, opacity: 0.4, paint: { type: 'solid' as const, color: { r: 0, g: 1, b: 0, a: 0.5 } } }];
    const range = [{ referenceId: 'range', visible: true, opacity: 0.8, paint: { type: 'linear' as const, angle: 0, stops: [] } }];
    const doc = makeFragmentFromPlainText('ABC');
    const text = (doc.get(0) as Y.XmlElement).get(0) as Y.XmlText;
    text.format(1, 1, { fills: { value: range } });
    text.format(2, 1, { fills: { value: [] } });
    const flat = flattenTextDoc({ ...CONTAINER, doc }, interner(), undefined, undefined, defaults);
    expect(flat.paragraphs[0]!.spans.map((span) => span.fills)).toEqual([defaults, range, []]);
  });
  it('gives a caret-only document one styled run rather than none', () => {
    const flat = flattenTextDoc(
      { ...CONTAINER, doc: makeFragmentFromPlainText('') },
      interner(),
    );

    // Index 0 specifically: render-core seeds the ParagraphStyle default from
    // `spans.first()`, so a run anywhere else would not be read.
    expect(flat.paragraphs).toHaveLength(1);
    const [span, ...rest] = flat.paragraphs[0]!.spans;
    expect(rest).toEqual([]);
    expect(span).toMatchObject({
      text: '',
      fontId: 0,
      fontSize: 16,
      fontWeight: 400,
      fontStyle: 'normal',
      lineHeightUnit: 'auto',
    });
  });

  it('gives a blank line BETWEEN two paragraphs the same treatment', () => {
    const flat = flattenTextDoc(
      { ...CONTAINER, doc: makeFragmentFromParagraphs(['A', '', 'B']) },
      interner(),
    );

    expect(flat.paragraphs.map((p) => p.spans.map((s) => s.text))).toEqual([
      ['A'],
      [''],
      ['B'],
    ]);
  });

  it('takes the caret’s style when one is supplied, and the engine defaults otherwise', () => {
    const styled = flattenTextDoc(
      { ...CONTAINER, doc: makeFragmentFromPlainText('') },
      interner(),
      {
        fontFamily: 'Lobster',
        fontWeight: 700,
        italic: true,
        fontSize: 30,
        lineHeight: { unit: 'px', value: 24 },
      },
    );

    expect(styled.paragraphs[0]!.spans[0]).toMatchObject({
      text: '',
      fontSize: 30,
      fontWeight: 700,
      fontStyle: 'italic',
      lineHeight: 24,
      lineHeightUnit: 'px',
    });
  });

  it('leaves a paragraph that HAS text exactly as it was', () => {
    // The synthesis must be invisible to every document that already carries a
    // run — this is shared paint code.
    const flat = flattenTextDoc(
      { ...CONTAINER, doc: makeFragmentFromPlainText('Hello') },
      interner(),
      {
        fontFamily: 'Lobster',
        fontWeight: 700,
        italic: true,
        fontSize: 30,
        lineHeight: { unit: 'px', value: 24 },
      },
    );

    expect(flat.paragraphs[0]!.spans).toHaveLength(1);
    expect(flat.paragraphs[0]!.spans[0]).toMatchObject({
      text: 'Hello',
      fontSize: 16,
      fontWeight: 400,
      fontStyle: 'normal',
    });
  });

  it('keeps the synthesized run at the empty paragraph’s own PM position', () => {
    const flat = flattenTextDoc(
      { ...CONTAINER, doc: makeFragmentFromParagraphs(['A', '', 'B']) },
      interner(),
    );

    // PM positions: <p>1 A 2</p> <p>4 5</p> <p>6 B 7</p> — the blank
    // paragraph's content sits at 4, where a caret in it would be.
    expect(flat.paragraphs.map((p) => p.spans[0]!.pmStart)).toEqual([1, 4, 6]);
  });
});

it.each(['balance', 'pretty'])(
  'shares %s paragraph policy between geometry and paint payloads',
  (strategy) => {
    const doc = buildTextDocFragment([
      {
        attrs: { textWrapStrategy: strategy },
        runs: [{ text: 'Less repetition. More imagination.', marks: [] }],
      },
    ]);
    expect(
      flattenTextDoc({ ...CONTAINER, doc }, interner()).paragraphs[0]!
        .textWrapStrategy,
    ).toBe(strategy);
  },
);
