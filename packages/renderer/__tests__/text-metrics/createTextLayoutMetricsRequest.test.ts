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

  it.each([{ textBytes: 3975, accepted: true }, { textBytes: 3976, accepted: false }])(
    'counts full run Fill payloads at the wire boundary ($textBytes bytes)',
    ({ textBytes, accepted }) => {
      // Container/paragraph/span + u16 count = 82; each solid Fill is 8 + 1 + 4.
      const fills = Array.from({ length: 3 }, () => solidFill({ r: 1, g: 0, b: 0, a: 1 }));
      const input = baseInput({ text: { ...BASE_TEXT, doc: makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'x'.repeat(textBytes), marks: { fills } }] },
      ]) } });
      if (accepted) expect(createTextLayoutMetricsRequest(input).document.byteLength).toBe(4096);
      else {
        const nativeArrayBuffer = globalThis.ArrayBuffer;
        const allocate = vi.fn((size: number) => Reflect.construct(nativeArrayBuffer, [size]));
        vi.stubGlobal('ArrayBuffer', allocate);
        try {
          expect(() => createTextLayoutMetricsRequest(input)).toThrow(expect.objectContaining({ kind: 'measurement-limit-exceeded' }));
          expect(allocate).not.toHaveBeenCalled();
        } finally { vi.unstubAllGlobals(); }
      }
    },
  );

  it('accepts the exact structural node boundary', () => {
    const request = createTextLayoutMetricsRequest(
      baseInput({
        text: {
          ...BASE_TEXT,
          doc: makeWrapperFragment({ breadth: MAX_SYNC_TEXT_MEASUREMENT_NODES }),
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
            doc: makeWrapperFragment({ depth: MAX_SYNC_TEXT_MEASUREMENT_DEPTH + 1 }),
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

  it('carries explicit width/height constraints and never a measured value', () => {
    const request = createTextLayoutMetricsRequest(
      baseInput({
        text: { ...BASE_TEXT, autoResize: 'auto-both' },
        boxWidth: 320,
        boxHeight: 240,
      }),
    );

    expect(request).not.toHaveProperty('autoResize');
    expect(request.boxWidth).toBe(320);
    expect(request.boxHeight).toBe(240);
    expect(request).not.toHaveProperty('measuredWidth');
    expect(request).not.toHaveProperty('resolvedFallbackFamily');
  });

  it('carries the identity fields (nodeId, revision) straight through', () => {
    const request = createTextLayoutMetricsRequest(
      baseInput({ nodeId: 'abc-123', revision: 42 }),
    );
    expect(request.nodeId).toBe('abc-123');
    expect(request.revision).toBe(42);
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

  it('returns a plain Uint8Array document with no extra measured fields on the request', () => {
    const request = createTextLayoutMetricsRequest(
      baseInput({
        text: {
          ...BASE_TEXT,
          doc: makeFragmentFromSpec([
            {
              type: 'paragraph',
              runs: [
                {
                  text: 'Hello',
                  marks: { fontSize: 32, fontFamily: 'Roboto Mono' },
                },
              ],
            },
          ]),
        },
      }),
    );

    expect(request.document).toBeInstanceOf(Uint8Array);
    expect(request.document.byteLength).toBeGreaterThan(0);
    expect(Object.keys(request).sort()).toEqual(
      [
        'boxHeight',
        'boxWidth',
        'document',
        'nodeId',
        'revision',
      ].sort(),
    );
  });

  it('encodes through the existing TEXT delta section encoder (byte-length matches encodeText directly)', () => {
    const text = {
      ...BASE_TEXT,
      doc: makeFragmentFromSpec([
        {
          type: 'paragraph',
          runs: [{ text: 'Hello', marks: { fontSize: 32 } }],
        },
      ]),
    };
    const internFont = createInterner();
    const request = createTextLayoutMetricsRequest(
      baseInput({ text, internFont }),
    );

    // Independently flatten + measure the SAME doc through the same encoder
    // functions the builder uses, with a fresh interner keyed the same way.
    const expectedFlat = flattenTextDoc(text, createInterner());
    const expectedByteLength = measureEncodedTextByteLength(expectedFlat);
    const expectedBuffer = new ArrayBuffer(expectedByteLength);
    encodeText(new DataView(expectedBuffer), 0, expectedFlat);

    expect(request.document.byteLength).toBe(expectedByteLength);
    expect([...request.document]).toEqual([...new Uint8Array(expectedBuffer)]);
  });

  it('produces a byte-identical document for identical input (deterministic encoding)', () => {
    const text = {
      ...BASE_TEXT,
      doc: makeFragmentFromSpec([
        {
          type: 'paragraph',
          runs: [
            { text: 'AB', marks: { fontSize: 20 } },
            { text: 'CD', marks: { fontWeight: 700 } },
          ],
        },
        { type: 'paragraph', runs: [{ text: 'second line' }] },
      ]),
    };

    const first = createTextLayoutMetricsRequest(
      baseInput({
        text,
        boxWidth: 150,
        boxHeight: 75,
        internFont: createInterner(),
      }),
    );
    const second = createTextLayoutMetricsRequest(
      baseInput({
        text,
        boxWidth: 150,
        boxHeight: 75,
        internFont: createInterner(),
      }),
    );

    expect([...second.document]).toEqual([...first.document]);
    expect(second).toEqual(first);
  });

  it('produces a different document when the underlying text differs', () => {
    const first = createTextLayoutMetricsRequest(
      baseInput({
        text: { ...BASE_TEXT, doc: makeFragmentFromPlainText('Hello') },
      }),
    );
    const second = createTextLayoutMetricsRequest(
      baseInput({
        text: { ...BASE_TEXT, doc: makeFragmentFromPlainText('Goodbye') },
      }),
    );

    expect([...second.document]).not.toEqual([...first.document]);
  });
});

describe('FixtureTextLayoutMetricsProvider', () => {
  const metrics: TextLayoutMetrics = {
    revision: 3,
    logicalSize: { width: 42, height: 18 },
    firstLine: { blockSize: 18, baselineFromTop: 14 },
  };

  it("returns the exact registered metrics and records every request it saw — built with the provider's own internFont, per the seam's fontId contract", () => {
    const provider = new FixtureTextLayoutMetricsProvider();
    provider.register('node-a', 3, metrics);

    // `internFont` MUST come from the exact provider that will measure the
    // request (see `TextLayoutMetricsProvider`'s doc comment) — using
    // `provider.internFont` here, not an ad hoc local interner, is the
    // pattern every real caller (including Scene Geometry) is expected to
    // follow.
    const request = createTextLayoutMetricsRequest(
      baseInput({
        nodeId: 'node-a',
        revision: 3,
        internFont: provider.internFont,
      }),
    );
    const result = provider.measureText(request);

    expect(result).toBe(metrics);
    expect(provider.requests).toEqual([request]);
  });

  it('throws on an unregistered nodeId:revision instead of estimating', () => {
    const provider = new FixtureTextLayoutMetricsProvider();
    const request = createTextLayoutMetricsRequest(
      baseInput({
        nodeId: 'node-b',
        revision: 5,
        internFont: provider.internFont,
      }),
    );

    expect(() => provider.measureText(request)).toThrow(
      'Missing text metrics fixture for node-b:5',
    );
  });

  it('distinguishes revisions of the same node — a stale revision is still unregistered', () => {
    const provider = new FixtureTextLayoutMetricsProvider();
    provider.register('node-c', 1, metrics);

    const staleRequest = createTextLayoutMetricsRequest(
      baseInput({
        nodeId: 'node-c',
        revision: 2,
        internFont: provider.internFont,
      }),
    );

    expect(() => provider.measureText(staleRequest)).toThrow(
      'Missing text metrics fixture for node-c:2',
    );
  });
});
