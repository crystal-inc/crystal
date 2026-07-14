import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildTextListDocFragment, createNode } from '../../../src/nodes';
import { createStandaloneSceneGraph } from '../../../src/testing';
import {
  canonicalizeNativeSceneResourceBundle,
  canonicalizeNativeSceneSnapshot,
  createNativeSceneResourceBundle,
  decodeNativeSceneResourceBundle,
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
  hashNativeSceneResourceBundle,
  NATIVE_SCENE_RESOURCE_LIMITS,
  NATIVE_SCENE_SNAPSHOT_LIMITS,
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

function addNode(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  id: string,
  init?: Parameters<typeof createNode>[1],
  parentId: string | null = null,
): void {
  const value = createNode('frame', init);
  value.id = id;
  value.name = id;
  graph.addNode(value, parentId);
}

function referenceSurfaceSnapshot() {
  const graph = createStandaloneSceneGraph();
  addNode(graph, 'screen');
  addNode(
    graph,
    'instance',
    {
      instance: { mainComponentId: 'set', activeVariantId: 'variant' },
      componentProperties: {
        values: { visible: true, label: 'Override', swap: 'icon-set' },
      },
    },
    'screen',
  );
  addNode(graph, 'set', {
    component: { isComponent: true },
    componentSet: { defaultVariantId: 'variant' },
    componentPropertyDefs: {
      definitions: [
        {
          id: 'visible',
          name: 'Visible',
          type: 'boolean',
          defaultValue: true,
        },
        { id: 'label', name: 'Label', type: 'text', defaultValue: 'Label' },
        {
          id: 'swap',
          name: 'Swap',
          type: 'instanceSwap',
          defaultValue: 'icon-set',
          preferredValues: ['other-set'],
        },
      ],
    },
  });
  addNode(graph, 'variant', { component: { isComponent: true } }, 'set');
  addNode(
    graph,
    'bound-child',
    { componentPropertyRefs: { visible: 'visible' } },
    'variant',
  );
  addNode(graph, 'icon-set', {
    component: { isComponent: true },
    componentSet: { defaultVariantId: 'icon-variant' },
  });
  addNode(
    graph,
    'icon-variant',
    { component: { isComponent: true } },
    'icon-set',
  );
  addNode(graph, 'other-set', {
    component: { isComponent: true },
    componentSet: { defaultVariantId: 'other-variant' },
  });
  addNode(
    graph,
    'other-variant',
    { component: { isComponent: true } },
    'other-set',
  );
  return encodeNativeSceneSnapshot(graph, ['screen']);
}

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

  it('snapshot hashes are deterministic and sensitive to generated semantic mutations', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(idArb, { minLength: 1, maxLength: 12 }),
        fc.array(finiteArb, { minLength: 1, maxLength: 12 }),
        (ids, values) => {
          const graph = createStandaloneSceneGraph();
          ids.forEach((id, index) => {
            const value = createNode('rect', {
              transform: { x: values[index % values.length] },
            });
            value.id = id;
            value.name = id;
            graph.addNode(value);
          });
          const snapshot = encodeNativeSceneSnapshot(graph, graph.getRootIds());
          const clone = JSON.parse(JSON.stringify(snapshot));
          expect(hashNativeSceneSnapshot(clone)).toBe(
            hashNativeSceneSnapshot(snapshot),
          );
          clone.nodes[0].name = `${clone.nodes[0].name}-changed`;
          expect(hashNativeSceneSnapshot(clone)).not.toBe(
            hashNativeSceneSnapshot(snapshot),
          );
        },
      ),
      { numRuns: 100 },
    );
  });

  it('rich text and the locked component/reference surface round-trip for generated values', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 24 }),
        fc.integer({ min: 0, max: 360 }),
        fc.boolean(),
        (textValue, angle, visible) => {
          const graph = createStandaloneSceneGraph();
          addNode(graph, 'set', {
            component: { isComponent: true },
            componentSet: { defaultVariantId: 'variant' },
            componentPropertyDefs: {
              definitions: [
                {
                  id: 'visible',
                  name: 'Visible',
                  type: 'boolean',
                  defaultValue: true,
                },
                {
                  id: 'label',
                  name: 'Label',
                  type: 'text',
                  defaultValue: 'Default',
                },
                {
                  id: 'swap',
                  name: 'Swap',
                  type: 'instanceSwap',
                  defaultValue: 'icon-set',
                },
              ],
            },
          });
          addNode(
            graph,
            'variant',
            {
              component: { isComponent: true },
              fills: {
                fills: [
                  {
                    paint: {
                      type: 'linear-gradient',
                      stops: [
                        {
                          position: 0,
                          color: { r: 1, g: 0, b: 0, a: 1 },
                        },
                        {
                          position: 1,
                          color: { r: 0, g: 0, b: 1, a: 1 },
                        },
                      ],
                      angle,
                    },
                    opacity: 1,
                    visible: true,
                  },
                ],
              },
            },
            'set',
          );
          const text = createNode('text', {
            componentPropertyRefs: { characters: 'label' },
          });
          text.id = 'text';
          text.name = 'text';
          text.components.text!.doc = buildTextListDocFragment(
            [
              {
                runs: [
                  {
                    text: textValue,
                    marks: [{ type: 'fontWeight', attrs: { value: 700 } }],
                  },
                ],
              },
              { runs: [{ text: 'List item', marks: [] }] },
            ],
            [
              { type: 'plain', level: 0 },
              { type: 'unordered', level: 0 },
            ],
          );
          graph.addNode(text, 'variant');
          addNode(
            graph,
            'bound-child',
            { componentPropertyRefs: { visible: 'visible' } },
            'variant',
          );
          addNode(graph, 'icon-set', {
            component: { isComponent: true },
            componentSet: { defaultVariantId: 'icon-variant' },
          });
          addNode(
            graph,
            'icon-variant',
            { component: { isComponent: true } },
            'icon-set',
          );
          addNode(graph, 'instance', {
            instance: { mainComponentId: 'set', activeVariantId: 'variant' },
            componentProperties: {
              values: { visible, label: textValue, swap: 'icon-set' },
            },
          });

          const snapshot = encodeNativeSceneSnapshot(graph, ['instance']);
          const decoded = decodeNativeSceneSnapshot(snapshot);
          expect(encodeNativeSceneSnapshot(decoded, snapshot.rootIds)).toEqual(
            snapshot,
          );
        },
      ),
      { numRuns: 50 },
    );
  });

  it('rejects generated malformed component-reference mutations', () => {
    const base = referenceSurfaceSnapshot();
    const mutationArb = fc.constantFrom(
      'default-not-member',
      'main-not-set',
      'active-not-member',
      'duplicate-definition',
      'unknown-property-value',
      'wrong-ref-type',
    );
    fc.assert(
      fc.property(mutationArb, (mutation) => {
        const snapshot = JSON.parse(JSON.stringify(base));
        const byId = (id: string) =>
          snapshot.nodes.find(
            (candidate: { id: string }) => candidate.id === id,
          );
        if (mutation === 'default-not-member')
          byId('set').components.componentSet.defaultVariantId = 'icon-variant';
        if (mutation === 'main-not-set')
          byId('instance').components.instance.mainComponentId = 'variant';
        if (mutation === 'active-not-member')
          byId('instance').components.instance.activeVariantId =
            'other-variant';
        if (mutation === 'duplicate-definition') {
          const definitions =
            byId('set').components.componentPropertyDefs.definitions;
          definitions.push({ ...definitions[0] });
        }
        if (mutation === 'unknown-property-value')
          byId('instance').components.componentProperties.values.unknown = true;
        if (mutation === 'wrong-ref-type')
          byId('bound-child').components.componentPropertyRefs.visible =
            'label';
        expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(
          /component|variant|property|definition|reference/i,
        );
      }),
      { numRuns: 24 },
    );
  });

  it('rejects generated malformed image hashes and engine-defined image ranges', () => {
    const graph = createStandaloneSceneGraph();
    const image = createNode('image', {
      image: {
        src: 'asset://image',
        fit: 'tile',
        tileScale: 1,
        adjustments: {
          exposure: 0,
          contrast: 0,
          saturation: 0,
          temperature: 0,
          tint: 0,
          highlights: 0,
          shadows: 0,
        },
      },
      fills: {
        fills: [
          {
            paint: {
              type: 'image',
              imageHash: 'a'.repeat(40),
              scaleMode: 'fill',
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    image.id = 'image';
    graph.addNode(image);
    const base = encodeNativeSceneSnapshot(graph, ['image']);
    const mutationArb = fc.oneof(
      fc.record({
        kind: fc.constant('hash' as const),
        value: fc.oneof(
          fc.string({ minLength: 1, maxLength: 39 }),
          fc.constant('g'.repeat(40)),
          fc.constant('A'.repeat(40)),
        ),
      }),
      fc.record({
        kind: fc.constant('adjustment' as const),
        value: fc.oneof(
          fc.double({ min: -100, max: -1.000_001, noNaN: true }),
          fc.double({ min: 1.000_001, max: 100, noNaN: true }),
        ),
      }),
      fc.record({
        kind: fc.constant('tileScale' as const),
        value: fc.double({ min: -100, max: 0, noNaN: true }),
      }),
    );
    fc.assert(
      fc.property(mutationArb, (mutation) => {
        const snapshot = JSON.parse(JSON.stringify(base));
        if (mutation.kind === 'hash')
          snapshot.nodes[0].components.fills.fills[0].paint.imageHash =
            mutation.value;
        if (mutation.kind === 'adjustment')
          snapshot.nodes[0].components.image.adjustments.exposure =
            mutation.value;
        if (mutation.kind === 'tileScale')
          snapshot.nodes[0].components.image.tileScale = mutation.value;
        expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(
          /hash|adjustment|tileScale|range|positive/i,
        );
      }),
      { numRuns: 100 },
    );
  });

  it('exercises actual snapshot and resource limit boundaries', () => {
    fc.assert(
      fc.property(fc.constantFrom('roots', 'fills', 'fonts'), (kind) => {
        if (kind === 'roots') {
          const graph = createStandaloneSceneGraph();
          const rootIds = Array.from(
            { length: NATIVE_SCENE_SNAPSHOT_LIMITS.maxRoots + 1 },
            (_unused, index) => `root-${index}`,
          );
          rootIds.forEach((id) => addNode(graph, id));
          expect(() =>
            encodeNativeSceneSnapshot(
              graph,
              rootIds.slice(0, NATIVE_SCENE_SNAPSHOT_LIMITS.maxRoots),
            ),
          ).not.toThrow();
          expect(() => encodeNativeSceneSnapshot(graph, rootIds)).toThrow(
            /roots/i,
          );
        }
        if (kind === 'fills') {
          const graph = createStandaloneSceneGraph();
          const fills = Array.from(
            { length: NATIVE_SCENE_SNAPSHOT_LIMITS.maxComponentItems + 1 },
            () => ({
              paint: {
                type: 'solid' as const,
                color: { r: 0, g: 0, b: 0, a: 1 },
              },
              opacity: 1,
              visible: true,
            }),
          );
          const atLimit = createStandaloneSceneGraph();
          addNode(atLimit, 'filled-at-limit', {
            fills: { fills: fills.slice(0, -1) },
          });
          expect(() =>
            encodeNativeSceneSnapshot(atLimit, ['filled-at-limit']),
          ).not.toThrow();
          addNode(graph, 'filled', { fills: { fills } });
          expect(() => encodeNativeSceneSnapshot(graph, ['filled'])).toThrow(
            /too many/i,
          );
        }
        if (kind === 'fonts') {
          const createFonts = (count: number) =>
            createNativeSceneResourceBundle({
              schemaVersion: 1,
              fonts: Array.from({ length: count }, (_unused, index) => ({
                id: `font-${index}`,
                family: 'Family',
                weight: 400,
                style: 'normal' as const,
                bytes: [index % 256],
              })),
              images: [],
              variableSets: [],
              variableModes: [],
              variableCollections: [],
              activeVariableModes: [],
            });
          expect(() =>
            createFonts(NATIVE_SCENE_RESOURCE_LIMITS.maxFonts),
          ).not.toThrow();
          expect(() =>
            createFonts(NATIVE_SCENE_RESOURCE_LIMITS.maxFonts + 1),
          ).toThrow(/font/i);
        }
      }),
      { numRuns: 9 },
    );
  });

  it('rejects invalid variable source grammar and unresolved generated references', () => {
    const invalidSourceArb = fc.oneof(
      fc.constantFrom('', 'not-a-number', '{unclosed', '100%-10'),
      idArb.map((path) => `{missing.${path}}`),
    );
    fc.assert(
      fc.property(invalidSourceArb, (source) => {
        expect(() =>
          createNativeSceneResourceBundle({
            schemaVersion: 1,
            fonts: [],
            images: [],
            variableSets: [
              {
                id: 'set',
                name: 'Set',
                variables: {
                  generated: {
                    name: 'Generated',
                    type: 'number',
                    value: { type: 'number', source },
                  },
                },
              },
            ],
            variableModes: [],
            variableCollections: [],
            activeVariableModes: [],
          }),
        ).toThrow(/source|reference|variable|parse/i);
      }),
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
