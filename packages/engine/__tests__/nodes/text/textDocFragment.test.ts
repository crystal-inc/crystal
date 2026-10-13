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
  it('round-trips a fragment through PM-JSON back to an equivalent fragment', () => {
    const json = textFragmentToPmJson(makeSource());
    const rebuilt = createStandaloneTextFragment(json);
    expect(textFragmentToPmJson(rebuilt)).toEqual(json);
  });

  it('returns a fragment integrated into its own standalone Y.Doc', () => {
    const fragment = createStandaloneTextFragment(
      textFragmentToPmJson(makeSource()),
    );
    expect(fragment.doc).toBeInstanceOf(Y.Doc);
  });
});

describe('cloneTextDocFragment', () => {
  it('produces a content-equal but distinct fragment', () => {
    const source = makeSource();
    const clone = cloneTextDocFragment(source);
    expect(clone).not.toBe(source);
    expect(textFragmentToPmJson(clone)).toEqual(textFragmentToPmJson(source));
  });

  it('detaches the clone — it lives in a different Y.Doc than the source (Yjs forbids one type, two parents)', () => {
    const source = makeSource();
    const clone = cloneTextDocFragment(source);
    expect(clone.doc).not.toBe(source.doc);
  });

  it('leaves the source fragment unchanged', () => {
    const source = makeSource();
    const before = textFragmentToPmJson(source);
    cloneTextDocFragment(source);
    expect(textFragmentToPmJson(source)).toEqual(before);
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
