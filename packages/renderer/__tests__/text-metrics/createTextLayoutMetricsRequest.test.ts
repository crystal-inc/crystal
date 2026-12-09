import * as Y from 'yjs';
import { solidFill } from '@repo/paint';
import { describe, expect, it, vi } from 'vitest';
import {
  encodeText,
  measureText as measureEncodedTextByteLength,
} from '../../src/render-core/delta/encodeSections';
import { flattenTextDoc } from '../../src/render-core/readback/flattenTextDoc';
import {
  createTextLayoutMetricsRequest,
  type CreateTextLayoutMetricsRequestInput,
} from '../../src/text-metrics/createTextLayoutMetricsRequest';
import { FixtureTextLayoutMetricsProvider } from './FixtureTextLayoutMetricsProvider';
import {
  MAX_SYNC_TEXT_MEASUREMENT_DEPTH,
  MAX_SYNC_TEXT_MEASUREMENT_NODES,
  TextLayoutMetricsError,
  type TextLayoutMetrics,
} from '../../src/text-metrics/types';
import {
  makeFragmentFromPlainText,
  makeFragmentFromSpec,
} from '../shapes/text/_fixtures';

/** A fresh, deterministic `(family, weight, italic) -> fontId` interner, keyed by first appearance. */
function createInterner(): (
  family: string,
  weight: number,
  italic: boolean,
) => number {
  const ids = new Map<string, number>();
  return (family, weight, italic) => {
    const key = `${family} ${weight} ${italic}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    return id;
  };
}

const BASE_TEXT: CreateTextLayoutMetricsRequestInput['text'] = {
  autoResize: 'auto-both',
  verticalAlign: 'top',
  textTruncation: 'none',
  maxLines: null,
  doc: makeFragmentFromPlainText('Hello'),
};

function baseInput(
  overrides: Partial<CreateTextLayoutMetricsRequestInput> = {},
): CreateTextLayoutMetricsRequestInput {
  return {
    nodeId: 'node-1',
    revision: 7,
    text: BASE_TEXT,
    boxWidth: 100,
    boxHeight: 50,
    internFont: createInterner(),
    ...overrides,
  };
}

function makeWrapperFragment(options: {
  readonly breadth?: number;
  readonly depth?: number;
}): Y.XmlFragment {
  const doc = new Y.Doc();
  const fragment = doc.get('t', Y.XmlFragment);
  if (options.breadth !== undefined) {
    fragment.insert(
      0,
      Array.from(
        { length: options.breadth },
        () => new Y.XmlElement('wrapper'),
      ),
    );
    return fragment;
  }

  let parent: Y.XmlFragment | Y.XmlElement = fragment;
  for (let index = 0; index < (options.depth ?? 0); index += 1) {
    const child = new Y.XmlElement('wrapper');
    parent.insert(0, [child]);
    parent = child;
  }
  return fragment;
}

describe('createTextLayoutMetricsRequest', () => {
  it('rejects a huge document before interning fonts or allocating its wire buffer', () => {
    const internFont = vi.fn(() => 0);
    const nativeArrayBuffer = globalThis.ArrayBuffer;
    const allocate = vi.fn((byteLength: number) =>
      Reflect.construct(nativeArrayBuffer, [byteLength]),
    );
    vi.stubGlobal('ArrayBuffer', allocate);

    let failure: unknown;
    try {
      createTextLayoutMetricsRequest({
        ...baseInput(),
        text: {
          ...BASE_TEXT,
          doc: makeFragmentFromPlainText('x'.repeat(1_000_000)),
        },
        internFont,
      });
    } catch (error) {
      failure = error;
    } finally {
      vi.unstubAllGlobals();
    }

    expect(failure).toBeInstanceOf(TextLayoutMetricsError);
    expect(failure).toMatchObject({ kind: 'measurement-limit-exceeded' });
    expect(internFont).not.toHaveBeenCalled();
    expect(allocate).not.toHaveBeenCalled();
  });

  it('rejects huge text nested outside a paragraph before materialising PM JSON', () => {
    const doc = new Y.Doc();
    const fragment = doc.get('t', Y.XmlFragment);
    const wrapper = new Y.XmlElement('wrapper');
    const text = new Y.XmlText();
    text.insert(0, 'x'.repeat(1_000_000));
    wrapper.insert(0, [text]);
    fragment.insert(0, [wrapper]);

    const toDelta = vi.spyOn(text, 'toDelta');
    const internFont = vi.fn(() => 0);
    const nativeArrayBuffer = globalThis.ArrayBuffer;
    const allocate = vi.fn((byteLength: number) =>
      Reflect.construct(nativeArrayBuffer, [byteLength]),
    );
    vi.stubGlobal('ArrayBuffer', allocate);

    let failure: unknown;
    try {
      createTextLayoutMetricsRequest({
        ...baseInput(),
        text: { ...BASE_TEXT, doc: fragment },
        internFont,
      });
    } catch (error) {
      failure = error;
    } finally {
      vi.unstubAllGlobals();
    }

    expect(failure).toBeInstanceOf(TextLayoutMetricsError);
    expect(failure).toMatchObject({ kind: 'measurement-limit-exceeded' });
    expect(toDelta).not.toHaveBeenCalled();
    expect(internFont).not.toHaveBeenCalled();
    expect(allocate).not.toHaveBeenCalled();
  });

  it('counts mark attributes on text nested outside a paragraph', () => {
    const doc = new Y.Doc();
    const fragment = doc.get('t', Y.XmlFragment);
    const wrapper = new Y.XmlElement('wrapper');
    const text = new Y.XmlText();
    text.insert(0, 'x', {
      fontFamily: {
        value: `Family-${'x'.repeat(5_000)}`,
        tokenRef: null,
      },
    });
    wrapper.insert(0, [text]);
    fragment.insert(0, [wrapper]);

    const internFont = vi.fn(() => 0);
    const nativeArrayBuffer = globalThis.ArrayBuffer;
    const allocate = vi.fn((byteLength: number) =>
      Reflect.construct(nativeArrayBuffer, [byteLength]),
    );
    vi.stubGlobal('ArrayBuffer', allocate);

    let failure: unknown;
    try {
      createTextLayoutMetricsRequest({
        ...baseInput(),
        text: { ...BASE_TEXT, doc: fragment },
        internFont,
      });
    } catch (error) {
      failure = error;
    } finally {
      vi.unstubAllGlobals();
    }

    expect(failure).toBeInstanceOf(TextLayoutMetricsError);
    expect(failure).toMatchObject({ kind: 'measurement-limit-exceeded' });
    expect(internFont).not.toHaveBeenCalled();
    expect(allocate).not.toHaveBeenCalled();
  });

  it('counts the empty paragraph font family before interning it', () => {
    const internFont = vi.fn(() => 0);
    const nativeArrayBuffer = globalThis.ArrayBuffer;
    const allocate = vi.fn((byteLength: number) =>
      Reflect.construct(nativeArrayBuffer, [byteLength]),
    );
    vi.stubGlobal('ArrayBuffer', allocate);

    let failure: unknown;
    try {
      createTextLayoutMetricsRequest({
        ...baseInput(),
        text: {
          ...BASE_TEXT,
          doc: makeFragmentFromPlainText(''),
        },
        emptyParagraphStyle: {
          fontFamily: `Family-${'x'.repeat(5_000)}`,
          fontWeight: 400,
          italic: false,
          fontSize: 16,
          lineHeight: { unit: 'auto' },
        },
        internFont,
      });
    } catch (error) {
      failure = error;
    } finally {
      vi.unstubAllGlobals();
    }

    expect(failure).toBeInstanceOf(TextLayoutMetricsError);
    expect(failure).toMatchObject({ kind: 'measurement-limit-exceeded' });
    expect(internFont).not.toHaveBeenCalled();
    expect(allocate).not.toHaveBeenCalled();
  });

  it('counts XML element names and attributes before materialising PM JSON', () => {
    const doc = new Y.Doc();
    const fragment = doc.get('t', Y.XmlFragment);
    const wrapper = new Y.XmlElement('wrapper');
    wrapper.setAttribute('textAlign', `left-${'x'.repeat(5_000)}`);
    fragment.insert(0, [wrapper]);

    const internFont = vi.fn(() => 0);
    const nativeArrayBuffer = globalThis.ArrayBuffer;
    const allocate = vi.fn((byteLength: number) =>
      Reflect.construct(nativeArrayBuffer, [byteLength]),
    );
    vi.stubGlobal('ArrayBuffer', allocate);

    let failure: unknown;
    try {
      createTextLayoutMetricsRequest({
        ...baseInput(),
        text: { ...BASE_TEXT, doc: fragment },
        internFont,
      });
    } catch (error) {
      failure = error;
    } finally {
      vi.unstubAllGlobals();
    }

    expect(failure).toBeInstanceOf(TextLayoutMetricsError);
    expect(failure).toMatchObject({ kind: 'measurement-limit-exceeded' });
    expect(internFont).not.toHaveBeenCalled();
    expect(allocate).not.toHaveBeenCalled();
  });

  it('counts deleted XML attribute keys retained by Yjs', () => {
    const doc = new Y.Doc();
    const fragment = doc.get('t', Y.XmlFragment);
    const wrapper = new Y.XmlElement('wrapper');
    fragment.insert(0, [wrapper]);
    for (let index = 0; index < 400; index += 1) {
      const key = `attribute-${index}`;
      wrapper.setAttribute(key, 'value');
      wrapper.removeAttribute(key);
    }

    const internFont = vi.fn(() => 0);
    const nativeArrayBuffer = globalThis.ArrayBuffer;
    const allocate = vi.fn((byteLength: number) =>
      Reflect.construct(nativeArrayBuffer, [byteLength]),
    );
    vi.stubGlobal('ArrayBuffer', allocate);

    let failure: unknown;
    try {
      createTextLayoutMetricsRequest({
        ...baseInput(),
        text: { ...BASE_TEXT, doc: fragment },
        internFont,
      });
    } catch (error) {
      failure = error;
    } finally {
      vi.unstubAllGlobals();
    }

    expect(failure).toBeInstanceOf(TextLayoutMetricsError);
    expect(failure).toMatchObject({ kind: 'measurement-limit-exceeded' });
    expect(internFont).not.toHaveBeenCalled();
    expect(allocate).not.toHaveBeenCalled();
  });

  it.each([
    { textBytes: 4_013, accepted: true },
    { textBytes: 4_014, accepted: true },
    { textBytes: 4_015, accepted: false },
  ])(
    'applies the inclusive wire boundary to a $textBytes-byte ASCII run',
    ({ textBytes, accepted }) => {
      const build = () =>
        createTextLayoutMetricsRequest(
          baseInput({
            text: {
              ...BASE_TEXT,
              doc: makeFragmentFromPlainText('x'.repeat(textBytes)),
            },
          }),
        );

      if (accepted) {
        expect(build().document.byteLength).toBe(82 + textBytes);
      } else {
        expect(build).toThrow(
          expect.objectContaining({ kind: 'measurement-limit-exceeded' }),
        );
      }
    },
  );

  it.each([
    { textBytes: 3975, accepted: true },
    { textBytes: 3976, accepted: false },
  ])(
    'counts full run Fill payloads at the wire boundary ($textBytes bytes)',
    ({ textBytes, accepted }) => {
      // Container/paragraph/span + u16 count = 82; each solid Fill is 8 + 1 + 4.
      const fills = Array.from({ length: 3 }, () =>
        solidFill({ r: 1, g: 0, b: 0, a: 1 }),
      );
      const input = baseInput({
        text: {
          ...BASE_TEXT,
          doc: makeFragmentFromSpec([
            {
              type: 'paragraph',
              runs: [{ text: 'x'.repeat(textBytes), marks: { fills } }],
            },
          ]),
        },
      });
      if (accepted)
        expect(createTextLayoutMetricsRequest(input).document.byteLength).toBe(
          4096,
        );
      else {
        const nativeArrayBuffer = globalThis.ArrayBuffer;
        const allocate = vi.fn((size: number) =>
          Reflect.construct(nativeArrayBuffer, [size]),
        );
        vi.stubGlobal('ArrayBuffer', allocate);
        try {
          expect(() => createTextLayoutMetricsRequest(input)).toThrow(
            expect.objectContaining({ kind: 'measurement-limit-exceeded' }),
          );
          expect(allocate).not.toHaveBeenCalled();
        } finally {
          vi.unstubAllGlobals();
        }
      }
    },
  );

  it('accepts the exact structural node boundary', () => {
    const request = createTextLayoutMetricsRequest(
      baseInput({
        text: {
          ...BASE_TEXT,
          doc: makeWrapperFragment({
            breadth: MAX_SYNC_TEXT_MEASUREMENT_NODES,
          }),
        },
      }),
    );

    expect(request.document.byteLength).toBeGreaterThan(0);
  });

  it('rejects one wrapper beyond the structural node boundary with a typed failure', () => {
    const internFont = vi.fn(() => 0);
    const build = () =>
      createTextLayoutMetricsRequest(
        baseInput({
          text: {
            ...BASE_TEXT,
            doc: makeWrapperFragment({
              breadth: MAX_SYNC_TEXT_MEASUREMENT_NODES + 1,
            }),
          },
          internFont,
        }),
      );

    expect(build).toThrow(
      expect.objectContaining({ kind: 'measurement-limit-exceeded' }),
    );
    expect(build).toThrow(
      `${MAX_SYNC_TEXT_MEASUREMENT_NODES + 1} document nodes exceeds the synchronous ${MAX_SYNC_TEXT_MEASUREMENT_NODES}-node limit`,
    );
    expect(internFont).not.toHaveBeenCalled();
  });

  it('accepts the exact structural depth boundary', () => {
    const request = createTextLayoutMetricsRequest(
      baseInput({
        text: {
          ...BASE_TEXT,
          doc: makeWrapperFragment({ depth: MAX_SYNC_TEXT_MEASUREMENT_DEPTH }),
        },
      }),
    );

    expect(request.document.byteLength).toBeGreaterThan(0);
  });

  it('rejects one wrapper beyond the structural depth boundary with a typed failure', () => {
    const internFont = vi.fn(() => 0);
    const build = () =>
      createTextLayoutMetricsRequest(
        baseInput({
          text: {
            ...BASE_TEXT,
            doc: makeWrapperFragment({
              depth: MAX_SYNC_TEXT_MEASUREMENT_DEPTH + 1,
            }),
          },
          internFont,
        }),
      );

    expect(build).toThrow(
      expect.objectContaining({ kind: 'measurement-limit-exceeded' }),
    );
    expect(build).toThrow(
      `${MAX_SYNC_TEXT_MEASUREMENT_DEPTH + 1} document depth exceeds the synchronous ${MAX_SYNC_TEXT_MEASUREMENT_DEPTH}-level limit`,
    );
    expect(internFont).not.toHaveBeenCalled();
  });

  it("carries the caret's typing style INSIDE the document, not beside it", () => {
    // The style of an empty paragraph reaches the provider as the style of the
    // synthesized zero-length run. There is deliberately no request field for
    // it: paint reads the same flattening, and a style that arrived by a route
    // paint cannot take is a style the two would disagree about.
    const style = {
      fontFamily: 'Lobster',
      fontWeight: 700,
      italic: true,
      fontSize: 24,
      lineHeight: { unit: 'px', value: 30 } as const,
    };
    const request = createTextLayoutMetricsRequest(
      baseInput({
        text: { ...BASE_TEXT, doc: makeFragmentFromPlainText('') },
        emptyParagraphStyle: style,
      }),
    );

    expect(request).not.toHaveProperty('emptyDocumentStyle');
    expect(request).not.toHaveProperty('emptyParagraphStyle');

    const plain = createTextLayoutMetricsRequest(
      baseInput({ text: { ...BASE_TEXT, doc: makeFragmentFromPlainText('') } }),
    );
    // Same empty document, different typing style ⇒ different bytes.
    expect([...request.document]).not.toEqual([...plain.document]);

    const flat = flattenTextDoc(
      { ...BASE_TEXT, doc: makeFragmentFromPlainText('') },
      createInterner(),
      style,
    );
    expect(flat.paragraphs[0]!.spans).toEqual([
      expect.objectContaining({
        text: '',
        fontSize: 24,
        fontWeight: 700,
        fontStyle: 'italic',
        lineHeight: 30,
        lineHeightUnit: 'px',
      }),
    ]);
  });

  it('preserves authored identity and box constraints in an exact, deterministic TEXT request', () => {
    const makeDoc = (leadingText: string) =>
      makeFragmentFromSpec([
        {
          type: 'paragraph',
          runs: [
            {
              text: leadingText,
              marks: { fontSize: 20, fontFamily: 'Roboto Mono' },
            },
            { text: 'CD', marks: { fontWeight: 700 } },
          ],
        },
        { type: 'paragraph', runs: [{ text: 'second line' }] },
      ]);
    const text = { ...BASE_TEXT, doc: makeDoc('AB') };
    const encode = (inputText = text) =>
      createTextLayoutMetricsRequest(
        baseInput({
          nodeId: 'abc-123',
          revision: 42,
          text: inputText,
          boxWidth: 320,
          boxHeight: 240,
          internFont: createInterner(),
        }),
      );
    const first = encode();
    expect(first).toEqual({
      nodeId: 'abc-123',
      revision: 42,
      boxWidth: 320,
      boxHeight: 240,
      document: expect.any(Uint8Array),
    });
    expect(Object.keys(first).sort()).toEqual([
      'boxHeight',
      'boxWidth',
      'document',
      'nodeId',
      'revision',
    ]);

    const flattened = flattenTextDoc(text, createInterner());
    const buffer = new ArrayBuffer(measureEncodedTextByteLength(flattened));
    encodeText(new DataView(buffer), 0, flattened);

    expect(first.document.byteLength).toBeGreaterThan(0);
    expect(first.document).toEqual(new Uint8Array(buffer));
    expect(encode()).toEqual(first);
    expect(encode({ ...text, doc: makeDoc('AB') })).toEqual(first);
    const changed = encode({ ...text, doc: makeDoc('ZB') });
    expect(changed.document.byteLength).toBe(first.document.byteLength);
    expect(changed.document).not.toEqual(first.document);
  });
});

describe('FixtureTextLayoutMetricsProvider', () => {
  it('records each request and refuses unregistered node or revision identities', () => {
    const provider = new FixtureTextLayoutMetricsProvider();
    const metrics: TextLayoutMetrics = {
      revision: 3,
      logicalSize: { width: 42, height: 18 },
      firstLine: { blockSize: 18, baselineFromTop: 14 },
    };
    provider.register('node-a', 3, metrics);

    // The font id space belongs to the provider that will measure the request.
    const build = (nodeId: string, revision: number) =>
      createTextLayoutMetricsRequest(
        baseInput({ nodeId, revision, internFont: provider.internFont }),
      );
    const known = build('node-a', 3);
    const wrongNode = build('node-b', 3);
    const wrongRevision = build('node-a', 5);

    expect(provider.measureText(known)).toBe(metrics);
    expect(() => provider.measureText(wrongNode)).toThrow(
      'Missing text metrics fixture for node-b:3',
    );
    expect(() => provider.measureText(wrongRevision)).toThrow(
      'Missing text metrics fixture for node-a:5',
    );
    expect(provider.requests).toEqual([known, wrongNode, wrongRevision]);
  });
});
