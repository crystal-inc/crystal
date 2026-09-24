import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildTextListDocFragment } from '../../../src/nodes';
import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '../../../src/testing';
import {
  canonicalizeNativeSceneResourceBundle,
  canonicalizeNativeSceneSnapshot,
  createNativeSceneResourceBundle,
  decodeNativeSceneResourceBundle,
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
  hashNativeSceneResourceBundle,
} from '../../../src/serialization';

const idArb = fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/);
const finiteArb = fc.integer({ min: -10_000, max: 10_000 });
const currentFlexArb = fc
  .record({
    direction: fc.constantFrom('horizontal' as const, 'vertical' as const),
    horizontalSizing: fc.constantFrom('fixed' as const, 'hug' as const),
    verticalSizing: fc.constantFrom('fixed' as const, 'hug' as const),
    horizontalAlignment: fc.constantFrom(
      'start' as const,
      'center' as const,
      'end' as const,
    ),
    verticalAlignment: fc.constantFrom(
      'start' as const,
      'center' as const,
      'end' as const,
      'baseline' as const,
    ),
    distribution: fc.constantFrom(
      'packed' as const,
      'between' as const,
      'around' as const,
      'evenly' as const,
    ),
    gap: fc.integer({ min: -100, max: 100 }),
    wrap: fc.boolean(),
    counterMode: fc.constantFrom('auto' as const, 'space-between' as const),
    counterGap: fc.option(fc.integer({ min: -100, max: 100 }), {
      nil: undefined,
    }),
    stacking: fc.constantFrom('last-on-top' as const, 'first-on-top' as const),
    padding: fc.record({
      top: fc.integer({ min: -100, max: 100 }),
      right: fc.integer({ min: -100, max: 100 }),
      bottom: fc.integer({ min: -100, max: 100 }),
      left: fc.integer({ min: -100, max: 100 }),
    }),
    strokesIncludedInLayout: fc.boolean(),
    transform: fc.record({
      x: finiteArb,
      y: finiteArb,
      width: fc.integer({ min: 1, max: 2_000 }),
      height: fc.integer({ min: 1, max: 2_000 }),
      rotation: fc.integer({ min: -180, max: 180 }),
      skew: fc.integer({ min: -45, max: 45 }),
      flipHorizontal: fc.boolean(),
    }),
    includeChild: fc.boolean(),
    item: fc.record({
      horizontalSizing: fc.constantFrom(
        'fixed' as const,
        'hug' as const,
        'fill' as const,
      ),
      verticalSizing: fc.constantFrom(
        'fixed' as const,
        'hug' as const,
        'fill' as const,
      ),
      participation: fc.constantFrom('flow' as const, 'absolute' as const),
      minWidth: fc.option(fc.integer({ min: 0, max: 500 }), { nil: undefined }),
      maxWidth: fc.option(fc.integer({ min: 0, max: 500 }), { nil: undefined }),
      minHeight: fc.option(fc.integer({ min: 0, max: 500 }), {
        nil: undefined,
      }),
      maxHeight: fc.option(fc.integer({ min: 0, max: 500 }), {
        nil: undefined,
      }),
    }),
  })
  .map((value) => {
    const mainAxis = value.direction;
    const crossAxis = mainAxis === 'horizontal' ? 'vertical' : 'horizontal';
    const sizing = {
      horizontal: value.horizontalSizing,
      vertical: value.verticalSizing,
    };
    const itemSizing = {
      horizontal: value.item.horizontalSizing,
      vertical: value.item.verticalSizing,
    };
    const hasFlowChild =
      value.includeChild && value.item.participation === 'flow';
    const wrap = value.direction === 'horizontal' && value.wrap;
    if (value.includeChild && wrap && itemSizing[crossAxis] === 'fill') {
      itemSizing[crossAxis] = 'fixed';
    }
    if (
      hasFlowChild &&
      (itemSizing[mainAxis] === 'fill' || value.distribution !== 'packed')
    ) {
      sizing[mainAxis] = 'fixed';
    }
    if (hasFlowChild && itemSizing[crossAxis] === 'fill') {
      sizing[crossAxis] = 'fixed';
    }
    const normalizeMax = (min: number | undefined, max: number | undefined) =>
      min === undefined || max === undefined ? max : Math.max(min, max);
    return {
      ...value,
      horizontalSizing: sizing.horizontal,
      verticalSizing: sizing.vertical,
      verticalAlignment:
        value.direction === 'horizontal' ||
        value.verticalAlignment !== 'baseline'
          ? value.verticalAlignment
          : ('center' as const),
      wrap,
      item: {
        ...value.item,
        horizontalSizing: itemSizing.horizontal,
        verticalSizing: itemSizing.vertical,
        maxWidth: normalizeMax(value.item.minWidth, value.item.maxWidth),
        maxHeight: normalizeMax(value.item.minHeight, value.item.maxHeight),
      },
    };
  });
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
      instance: { componentSetId: 'set', variantId: 'variant' },
      componentProperties: {
        values: { visible: true, label: 'Override', swap: 'icon-set' },
      },
    },
    'screen',
  );
  addNode(graph, 'set', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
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
  addNode(graph, 'variant', { componentVariant: { coordinates: {} } }, 'set');
  addNode(
    graph,
    'bound-child',
    { componentPropertyRefs: { visible: 'visible' } },
    'variant',
  );
  addNode(graph, 'icon-set', {
    componentSet: { defaultVariantId: 'icon-variant', variantAxes: [] },
  });
  addNode(
    graph,
    'icon-variant',
    { componentVariant: { coordinates: {} } },
    'icon-set',
  );
  addNode(graph, 'other-set', {
    componentSet: { defaultVariantId: 'other-variant', variantAxes: [] },
  });
  addNode(
    graph,
    'other-variant',
    { componentVariant: { coordinates: {} } },
    'other-set',
  );
  return encodeNativeSceneSnapshot(graph, ['screen']);
}

describe('Native scene serialization properties', () => {
  it('[AL-PROPERTY-017] current Flex authored fields and geometry are byte-stable through save/reload', () => {
    fc.assert(
      fc.property(currentFlexArb, (value) => {
        const graph = createStandaloneSceneGraph();
        const frame = createNode('frame', {
          transform: value.transform,
          children: {
            clipContent: false,
            flexLayout: {
              mode: 'flex',
              direction: value.direction,
              sizing: {
                horizontal: value.horizontalSizing,
                vertical: value.verticalSizing,
              },
              alignment: {
                horizontal: value.horizontalAlignment,
                vertical: value.verticalAlignment,
              },
              distribution: {
                mode: value.distribution,
                gap: value.gap,
              },
              wrap: value.direction === 'horizontal' && value.wrap,
              counterAxis: {
                mode: value.counterMode,
                ...(value.counterGap === undefined
                  ? {}
                  : { gap: value.counterGap }),
              },
              stacking: value.stacking,
              padding: value.padding,
              strokesIncludedInLayout: value.strokesIncludedInLayout,
            },
          },
        });
        frame.id = 'frame';
        graph.addNode(frame);
        if (value.includeChild) {
          const item = {
            sizing: {
              horizontal: value.item.horizontalSizing,
              vertical: value.item.verticalSizing,
            },
            participation: value.item.participation,
            bounds: {
              horizontal: {
                ...(value.item.minWidth === undefined
                  ? {}
                  : { min: value.item.minWidth }),
                ...(value.item.maxWidth === undefined
                  ? {}
                  : { max: value.item.maxWidth }),
              },
              vertical: {
                ...(value.item.minHeight === undefined
                  ? {}
                  : { min: value.item.minHeight }),
                ...(value.item.maxHeight === undefined
                  ? {}
                  : { max: value.item.maxHeight }),
              },
            },
          };
          const child = createNode('rect', {
            transform: {
              x: value.transform.x + 1,
              y: value.transform.y + 2,
              width: Math.max(1, Math.round(value.transform.width / 2)),
              height: Math.max(1, Math.round(value.transform.height / 2)),
              rotation: value.transform.rotation,
              skew: value.transform.skew,
              flipHorizontal: value.transform.flipHorizontal,
            },
            layoutChild: item,
          });
          child.id = 'child';
          graph.addNode(child, frame.id);
        }

        const saved = encodeNativeSceneSnapshot(graph, ['frame']);
        const reloaded = decodeNativeSceneSnapshot(saved);

        expect(encodeNativeSceneSnapshot(reloaded, ['frame'])).toEqual(saved);
      }),
      { numRuns: 200 },
    );
  });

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

  it('nested component-set closure round-trips across selected-root and sibling-order combinations', () => {
    fc.assert(
      fc.property(
        fc.record({
          selectComponentInstance: fc.boolean(),
          selectSetInstance: fc.boolean(),
          selectOrdinary: fc.boolean(),
          selectedVariantFirst: fc.boolean(),
          selectedVariantBeforeSibling: fc.boolean(),
          ordinaryBeforeSet: fc.boolean(),
        }),
        ({
          selectComponentInstance,
          selectSetInstance,
          selectOrdinary,
          selectedVariantFirst,
          selectedVariantBeforeSibling,
          ordinaryBeforeSet,
        }) => {
          const graph = createStandaloneSceneGraph();
          addNode(graph, 'outer-set', {
            componentSet: {
              defaultVariantId: 'outer-variant',
              variantAxes: [],
            },
          });
          addNode(
            graph,
            'outer-variant',
            { componentVariant: { coordinates: {} } },
            'outer-set',
          );
          if (ordinaryBeforeSet)
            addNode(graph, 'ordinary', undefined, 'outer-variant');
          addNode(
            graph,
            'set',
            {
              componentSet: { defaultVariantId: 'variant', variantAxes: [] },
            },
            'outer-variant',
          );
          const variants = selectedVariantBeforeSibling
            ? ['variant', 'other-variant']
            : ['other-variant', 'variant'];
          for (const variantId of variants) {
            addNode(
              graph,
              variantId,
              { componentVariant: { coordinates: {} } },
              'set',
            );
          }
          if (!ordinaryBeforeSet)
            addNode(graph, 'ordinary', undefined, 'outer-variant');
          addNode(graph, 'component-instance', {
            instance: {
              componentSetId: 'outer-set',
              variantId: 'outer-variant',
            },
          });
          addNode(graph, 'set-instance', {
            instance: {
              componentSetId: 'set',
              variantId: 'variant',
            },
          });
          addNode(graph, 'unrelated');

          const instanceRootIds = [
            ...(selectOrdinary ? ['ordinary'] : []),
            ...(selectComponentInstance ? ['component-instance'] : []),
            ...(selectSetInstance ? ['set-instance'] : []),
          ];
          const rootIds = selectedVariantFirst
            ? ['variant', ...instanceRootIds]
            : [...instanceRootIds, 'variant'];
          const snapshot = encodeNativeSceneSnapshot(graph, rootIds);
          const actualIds = snapshot.nodes.map(({ id }) => id);
          const expectedIds = new Set(rootIds);
          expectedIds.add('set');
          expectedIds.add('variant');
          expectedIds.add('other-variant');
          if (selectComponentInstance) {
            expectedIds.add('outer-set');
            expectedIds.add('outer-variant');
            expectedIds.add('ordinary');
          }

          expect(snapshot.rootIds).toEqual(rootIds);
          expect(new Set(actualIds)).toEqual(expectedIds);
          expect(actualIds).toHaveLength(expectedIds.size);
          expect(actualIds).not.toContain('unrelated');

          const decoded = decodeNativeSceneSnapshot(snapshot);
          expect(decoded.getParent('variant')?.id).toBe('set');
          expect(decoded.getChildIds('set')).toEqual(variants);
          if (selectComponentInstance) {
            expect(decoded.getParent('set')?.id).toBe('outer-variant');
            expect(decoded.getChildIds('outer-variant')).toEqual(
              selectOrdinary
                ? ['set']
                : ordinaryBeforeSet
                  ? ['ordinary', 'set']
                  : ['set', 'ordinary'],
            );
          }
          if (selectOrdinary) expect(decoded.getParent('ordinary')).toBeNull();
          else if (!selectComponentInstance)
            expect(decoded.getNode('ordinary')).toBeUndefined();
          expect(encodeNativeSceneSnapshot(decoded, rootIds)).toEqual(snapshot);
        },
      ),
      { numRuns: 128 },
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
            schemaVersion: 2,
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
            tokenSets:
              ids.length > 0
                ? [
                    {
                      id: 'generated-set',
                      name: 'Generated',
                      tokens: {
                        [ids[0]!]: {
                          name: ids[0]!,
                          type: 'fontFamily' as const,
                          value: {
                            type: 'fontFamily' as const,
                            source: ids[0]!,
                          },
                        },
                      },
                    },
                  ]
                : [],
            themes: [],
            themeGroups: [],
            activeThemes: [],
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
            componentSet: { defaultVariantId: 'variant', variantAxes: [] },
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
              componentVariant: { coordinates: {} },
              fills: {
                fills: [
                  {
                    paint: {
                      type: 'linear-gradient',
                      stops: [
                        {
                          id: 'stop-0',
                          position: 0,
                          color: { r: 1, g: 0, b: 0, a: 1 },
                        },
                        {
                          id: 'stop-1',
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
            componentSet: { defaultVariantId: 'icon-variant', variantAxes: [] },
          });
          addNode(
            graph,
            'icon-variant',
            { componentVariant: { coordinates: {} } },
            'icon-set',
          );
          addNode(graph, 'instance', {
            instance: { componentSetId: 'set', variantId: 'variant' },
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
          byId('instance').components.instance.componentSetId = 'variant';
        if (mutation === 'active-not-member')
          byId('instance').components.instance.variantId = 'other-variant';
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

  it.each([
    [
      'variantOptions on boolean',
      {
        id: 'invalid',
        name: 'Invalid',
        type: 'boolean',
        defaultValue: true,
        variantOptions: ['True'],
      },
    ],
    [
      'variantOptions on text',
      {
        id: 'invalid',
        name: 'Invalid',
        type: 'text',
        defaultValue: 'Text',
        variantOptions: ['Text'],
      },
    ],
    [
      'variantOptions on instanceSwap',
      {
        id: 'invalid',
        name: 'Invalid',
        type: 'instanceSwap',
        defaultValue: 'icon-set',
        variantOptions: ['icon-set'],
      },
    ],
    [
      'preferredValues on boolean',
      {
        id: 'invalid',
        name: 'Invalid',
        type: 'boolean',
        defaultValue: true,
        preferredValues: ['icon-set'],
      },
    ],
  ])('rejects %s', (_label, invalidDefinition) => {
    const snapshot = JSON.parse(JSON.stringify(referenceSurfaceSnapshot()));
    snapshot.nodes
      .find(({ id }: { id: string }) => id === 'set')
      .components.componentPropertyDefs.definitions.push(invalidDefinition);
    expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(
      /variantOptions|preferredValues|defaultValue/i,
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

  it('rejects generated out-of-range colors and non-canonical gradient stops', () => {
    const graph = createStandaloneSceneGraph();
    addNode(graph, 'gradient', {
      fills: {
        fills: [
          {
            paint: {
              type: 'linear-gradient',
              stops: [
                {
                  id: 'stop-0',
                  position: 0,
                  color: { r: 1, g: 0, b: 0, a: 1 },
                },
                {
                  id: 'stop-1',
                  position: 1,
                  color: { r: 0, g: 0, b: 1, a: 1 },
                },
              ],
              angle: 0,
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    const base = encodeNativeSceneSnapshot(graph, ['gradient']);
    const mutationArb = fc.oneof(
      fc.record({
        kind: fc.constant('channel' as const),
        channel: fc.constantFrom('r', 'g', 'b', 'a'),
        value: fc.oneof(
          fc.double({ min: -100, max: -0.000_001, noNaN: true }),
          fc.double({ min: 1.000_001, max: 100, noNaN: true }),
        ),
      }),
      fc.record({
        kind: fc.constant('position' as const),
        value: fc.oneof(
          fc.double({ min: -100, max: -0.000_001, noNaN: true }),
          fc.double({ min: 1.000_001, max: 100, noNaN: true }),
        ),
      }),
      fc.record({ kind: fc.constant('descending' as const) }),
    );

    fc.assert(
      fc.property(mutationArb, (mutation) => {
        const snapshot = JSON.parse(JSON.stringify(base));
        const stops = snapshot.nodes[0].components.fills.fills[0].paint.stops;
        if (mutation.kind === 'channel')
          stops[0].color[mutation.channel] = mutation.value;
        if (mutation.kind === 'position') stops[0].position = mutation.value;
        if (mutation.kind === 'descending') {
          stops[0].position = 0.75;
          stops[1].position = 0.25;
        }
        expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(
          /color|channel|range|stop|position|ascending/i,
        );
      }),
      { numRuns: 100 },
    );
  });

  it('rejects invalid token source grammar and unresolved generated references', () => {
    // `100%-10` used to sit in this list. It is legal arithmetic now that the
    // evaluator reads units (it is `1 - 10`), so asserting it is rejected would
    // pin the workaround rather than the rule. `16pt * 2` replaces it and makes
    // the same point more sharply: the unit is UNKNOWN, so it survives
    // normalization, reaches the evaluator as a bare identifier, and is
    // refused there.
    const invalidSourceArb = fc.oneof(
      fc.constantFrom('', 'not-a-number', '{unclosed', '16pt * 2'),
      idArb.map((path) => `{missing.${path}}`),
    );
    fc.assert(
      fc.property(invalidSourceArb, (source) => {
        expect(() =>
          createNativeSceneResourceBundle({
            schemaVersion: 2,
            fonts: [],
            images: [],
            tokenSets: [
              {
                id: 'set',
                name: 'Set',
                tokens: {
                  generated: {
                    name: 'Generated',
                    type: 'number',
                    value: { type: 'number', source },
                  },
                },
              },
            ],
            themes: [],
            themeGroups: [],
            activeThemes: [],
          }),
        ).toThrow(/source|reference|token|parse/i);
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
      instance: { componentSetId: 'missing', variantId: 'missing' },
    });
    instance.id = 'instance';
    graph.addNode(instance);
    expect(() => encodeNativeSceneSnapshot(graph, ['instance'])).toThrow(
      /reference/i,
    );
  });
});
