import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createNode } from '../../../src/nodes';
import { createStandaloneSceneGraph } from '../../../src/testing';
import {
  canonicalizeNativeSceneResourceBundle,
  canonicalizeNativeSceneSnapshot,
  createNativeSceneResourceBundle,
  decodeNativeSceneResourceBundle,
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  hashNativeSceneResourceBundle,
} from '../../../src/serialization';

const idArb = fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/);
const finiteArb = fc.integer({ min: -10_000, max: 10_000 });
const forestArb = fc
  .uniqueArray(idArb, { minLength: 0, maxLength: 20 })
  .chain((ids) =>
    fc
      .tuple(
        fc.array(finiteArb, { minLength: ids.length, maxLength: ids.length }),
        fc.array(fc.nat(), { minLength: ids.length, maxLength: ids.length }),
      )
      .map(([xs, parentHints]) => ({
        ids,
        xs,
        parents: ids.map((_id, index) => {
          if (index === 0) return null;
          const slot = parentHints[index]! % (index + 1);
          return slot === index ? null : ids[slot]!;
        }),
      })),
  );

describe('Native scene serialization properties', () => {
  it('canonicalize(encode(decode(snapshot))) is stable', () => {
    fc.assert(
      fc.property(forestArb, ({ ids, xs, parents }) => {
        const graph = createStandaloneSceneGraph();
        ids.forEach((id, index) => {
          const value = createNode('frame', {
            transform: { x: xs[index] },
          });
          value.id = id;
          value.name = id;
          graph.addNode(value, parents[index]);
        });
        const snapshot = encodeNativeSceneSnapshot(graph, graph.getRootIds());
        const decoded = decodeNativeSceneSnapshot(snapshot);
        expect(
          canonicalizeNativeSceneSnapshot(
            encodeNativeSceneSnapshot(decoded, snapshot.rootIds),
          ),
        ).toBe(canonicalizeNativeSceneSnapshot(snapshot));
      }),
      { numRuns: 100 },
    );
  });

  it('decode(encode(graph)) preserves canonical supported state without aliasing the DTO', () => {
    fc.assert(
      fc.property(forestArb, ({ ids, xs, parents }) => {
        const graph = createStandaloneSceneGraph();
        ids.forEach((id, index) => {
          const value = createNode('frame', {
            transform: { x: xs[index], width: Math.abs(xs[index]!) + 1 },
          });
          value.id = id;
          graph.addNode(value, parents[index]);
        });
        const snapshot = encodeNativeSceneSnapshot(graph, graph.getRootIds());
        const before = canonicalizeNativeSceneSnapshot(snapshot);
        const decoded = decodeNativeSceneSnapshot(snapshot);
        if (ids[0])
          decoded.updateComponent(ids[0], 'transform', { x: 999_999 });
        expect(canonicalizeNativeSceneSnapshot(snapshot)).toBe(before);
      }),
      { numRuns: 100 },
    );
  });

  it('resource decode does not alias records or exact bytes and hashes cover both', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(idArb, { maxLength: 12 }),
        fc.array(fc.integer({ min: 0, max: 255 }), {
          minLength: 1,
          maxLength: 256,
        }),
        (ids, bytes) => {
          const created = createNativeSceneResourceBundle({
            schemaVersion: 1,
            fonts: ids.map((id) => ({
              id,
              family: id,
              weight: 400,
              style: 'normal' as const,
              bytes,
            })),
            images: ids.map((id, index) => ({
              id: `image-${id}`,
              mimeType: 'image/png' as const,
              width: index + 1,
              height: 1,
              bytes,
            })),
            variableSets:
              ids.length > 0
                ? [
                    {
                      id: 'generated-set',
                      name: 'Generated',
                      variables: {
                        [ids[0]!]: {
                          name: ids[0]!,
                          type: 'string' as const,
                          value: { type: 'string' as const, source: ids[0]! },
                        },
                      },
                    },
                  ]
                : [],
            variableModes: [],
            variableCollections: [],
            activeVariableModes: [],
          });
          const input = JSON.parse(JSON.stringify(created));
          const decoded = decodeNativeSceneResourceBundle(input);
          expect(canonicalizeNativeSceneResourceBundle(decoded)).toBe(
            canonicalizeNativeSceneResourceBundle(created),
          );
          expect(hashNativeSceneResourceBundle(decoded)).toBe(
            hashNativeSceneResourceBundle(created),
          );
          if (decoded.fonts[0])
            expect(decoded.fonts[0].bytes).not.toBe(input.fonts[0].bytes);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('rejects arbitrary non-finite numbers, prototypes, cycles, and malformed references', () => {
    const graphWithRect = createStandaloneSceneGraph();
    const rect = createNode('rect');
    rect.id = 'rect';
    graphWithRect.addNode(rect);
    const base = encodeNativeSceneSnapshot(graphWithRect, ['rect']);
    for (const value of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const malformed = JSON.parse(JSON.stringify(base));
      malformed.nodes[0].components.transform.x = value;
      expect(() => decodeNativeSceneSnapshot(malformed)).toThrow(/non-finite/i);
    }
    const withFunction = JSON.parse(JSON.stringify(base));
    withFunction.nodes[0].components.transform.x = () => 1;
    expect(() => decodeNativeSceneSnapshot(withFunction)).toThrow(
      /JSON-compatible/i,
    );
    const proto = Object.create({ inherited: true }) as Record<string, unknown>;
    Object.assign(proto, base);
    expect(() => decodeNativeSceneSnapshot(proto as never)).toThrow(
      /prototype/i,
    );
    const cyclic: Record<string, unknown> = { ...base };
    cyclic.self = cyclic;
    expect(() => decodeNativeSceneSnapshot(cyclic as never)).toThrow(/cycle/i);

    const hierarchyCycle = JSON.parse(JSON.stringify(base));
    hierarchyCycle.rootIds = [];
    hierarchyCycle.nodes.push({
      ...hierarchyCycle.nodes[0],
      id: 'other',
      parentId: 'rect',
    });
    hierarchyCycle.nodes[0].parentId = 'other';
    expect(() => decodeNativeSceneSnapshot(hierarchyCycle)).toThrow(/cycle/i);

    const graphWithText = createStandaloneSceneGraph();
    const text = createNode('text');
    text.id = 'text';
    graphWithText.addNode(text);
    const malformedText = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graphWithText, ['text'])),
    );
    malformedText.nodes[0].components.text.doc = {
      type: 'doc',
      content: [{ type: 'unknown-block' }],
    };
    expect(() => decodeNativeSceneSnapshot(malformedText)).toThrow(
      /doc|ProseMirror|invalid/i,
    );

    const graph = createStandaloneSceneGraph();
    const instance = createNode('frame', {
      instance: { mainComponentId: 'missing', activeVariantId: 'missing' },
    });
    instance.id = 'instance';
    graph.addNode(instance);
    expect(() => encodeNativeSceneSnapshot(graph, ['instance'])).toThrow(
      /reference/i,
    );
  });
});
