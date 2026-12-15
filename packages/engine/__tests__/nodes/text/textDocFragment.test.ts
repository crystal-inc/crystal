import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { buildTextDocFragment } from '../../../src/nodes/text/buildTextDocFragment';
import {
  captureTextRelativeRange,
  cloneTextDocFragment,
  createStandaloneTextFragment,
  hydrateTextFragment,
  resolveTextRelativeRange,
  textFragmentToPmJson,
} from '../../../src/nodes/text/textDocFragment';
import { mapTextRangeFills } from '../../../src/nodes/text/textFills';
import type { Fill } from '@repo/paint';

/** A multi-paragraph source doc (populated + empty + populated) with a mark. */
function makeSource(): Y.XmlFragment {
  return buildTextDocFragment([
    {
      runs: [
        {
          text: 'Hello',
          marks: [{ type: 'fontSize', attrs: { value: 18, tokenRef: null } }],
        },
      ],
    },
    { runs: [] },
    { runs: [{ text: 'World', marks: [] }] },
  ]);
}

describe('textFragmentToPmJson + createStandaloneTextFragment', () => {
  it('round-trips a fragment through PM-JSON into its own standalone Y.Doc', () => {
    const source = makeSource();
    const json = textFragmentToPmJson(source);
    const rebuilt = createStandaloneTextFragment(json);
    expect(textFragmentToPmJson(rebuilt)).toEqual(json);
    expect(rebuilt.doc).toBeInstanceOf(Y.Doc);
    expect(rebuilt.doc).not.toBe(source.doc);
  });
});

describe('cloneTextDocFragment', () => {
  it('copies content into a distinct Y.Doc without mutating the source fragment', () => {
    const source = makeSource();
    const original = textFragmentToPmJson(source);
    const clone = cloneTextDocFragment(source);
    expect(clone).not.toBe(source);
    expect(clone.doc).toBeInstanceOf(Y.Doc);
    expect(clone.doc).not.toBe(source.doc);
    expect(textFragmentToPmJson(clone)).toEqual(original);
    expect(textFragmentToPmJson(source)).toEqual(original);
  });
});

describe('hydrateTextFragment', () => {
  it('hydrates PM-JSON into a caller-provided fragment attached to a Y.Doc', () => {
    const json = textFragmentToPmJson(makeSource());
    const doc = new Y.Doc();
    const target = doc.get('text-doc', Y.XmlFragment);
    hydrateTextFragment(target, json);
    expect(textFragmentToPmJson(target)).toEqual(json);
  });
});

describe('text relative ranges', () => {
  it('keeps the same semantic text range when concurrent content is inserted before it', () => {
    const fragment = buildTextDocFragment([
      { runs: [{ text: 'Hello', marks: [] }] },
    ]);
    const relative = captureTextRelativeRange(fragment, { from: 2, to: 5 });
    const paragraph = fragment.get(0) as Y.XmlElement;
    const text = paragraph.get(0) as Y.XmlText;

    text.insert(0, 'X');

    expect(resolveTextRelativeRange(fragment, relative)).toEqual({
      from: 3,
      to: 6,
    });
  });
});

it('omits normal wrapping from canonical JSON to preserve the legacy default document shape', () => {
  const fragment = buildTextDocFragment([
    {
      attrs: { textWrapStrategy: 'wrap' },
      runs: [{ text: 'Normal', marks: [] }],
    },
  ]);
  expect(textFragmentToPmJson(fragment).content[0].attrs).not.toHaveProperty(
    'textWrapStrategy',
  );
});

describe('textFragmentToPmJson canonical form', () => {
  const lineHeight = {
    type: 'lineHeight',
    attrs: { value: { unit: 'px', value: 20 }, tokenRef: null },
  };
  const fills = {
    type: 'fills',
    attrs: {
      value: [
        {
          referenceId: 'f1',
          opacity: 1,
          visible: true,
          paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
        },
      ],
      tokenRef: null,
    },
  };

  it('lists marks in schema order whatever order the body gained them in', () => {
    const fragment = createStandaloneTextFragment({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Hello', marks: [lineHeight] }],
        },
      ],
    });
    // A fill written onto text that already carries a later-ranked mark, as
    // a token-bound span fill resolves after the run's typography.
    mapTextRangeFills(
      fragment,
      [],
      { from: 1, to: 6 },
      () => fills.attrs.value as Fill[],
    );

    const json = textFragmentToPmJson(fragment);

    expect(
      json.content![0]!.content![0]!.marks!.map(
        (mark: { type: string }) => mark.type,
      ),
    ).toEqual(['fills', 'lineHeight']);
  });

  it('joins adjacent runs whose marks are equal', () => {
    const fragment = createStandaloneTextFragment({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Hello', marks: [fills] }],
        },
      ],
    });
    // An equal but distinct value object splits the Yjs formatting run.
    const text = (fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText;
    text.format(2, 3, { fills: structuredClone(fills.attrs) });

    const json = textFragmentToPmJson(fragment);

    expect(json.content![0]!.content).toEqual([
      { type: 'text', text: 'Hello', marks: [fills] },
    ]);
  });
});
