import { describe, expect, it, vi } from 'vitest';
import { perCornerValue, uniformValue } from '@repo/shared';
import {
  buildTextListDocFragment,
  textFragmentToPmJson,
} from '../../src/nodes';
import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '../../src/testing';
import {
  canonicalizeNativeSceneSnapshot,
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
  parseNativeSceneSnapshot,
} from '../../src/serialization';
import { componentLayerId, variantAxisId } from '../../src/scene';

function node(
  type: Parameters<typeof createNode>[0],
  id: string,
  init?: Parameters<typeof createNode>[1],
) {
  const value = createNode(type, init);
  value.id = id;
  value.name = id;
  return value;
}

interface MutableMarkedTextDoc {
  content: [
    {
      attrs: { textAlign?: string };
      content: [
        {
          marks: Array<{
            type: string;
            attrs: Record<string, unknown>;
          }>;
        },
      ];
    },
  ];
}

describe('NativeSceneSnapshotV4', () => {
  it('rejects the legacy V3 discriminator without a compatibility reader', () => {
    expect(() =>
      parseNativeSceneSnapshot({ schemaVersion: 3, nodes: [], rootIds: [] }),
    ).toThrow('Unsupported native scene snapshot schemaVersion');
  });
  it('uses canonical Theme overrides and preserves node and instance Token sources exactly', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'set', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }));
    graph.addNode(node('frame', 'variant', {
      componentVariant: { coordinates: {} },
    }), 'set');
    graph.addNode(node('rect', 'layer', {
      componentLayer: { id: componentLayerId('card-layer') },
    }), 'variant');
    graph.addNode(node('frame', 'root', {
      instance: { componentSetId: 'set', variantId: 'variant' },
      valueSources: {
        sources: {
          'fills.fill-ref.color': {
            source: '{color.brand}',
            subField: 'color',
            modifier: {
              type: 'mix',
              value: '25%',
              space: 'p3',
              color: '#ffffffff',
            },
          },
        },
      },
      variableModeOverrides: { overrides: { scheme: 'dark' } },
      instanceOverrides: {
        properties: [{
          layerPath: [componentLayerId('card-layer')],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: {
            kind: 'value',
            value: 0.5,
            valueSource: { source: '{opacity.muted}' },
          },
        }],
      },
    }));

    const snapshot = encodeNativeSceneSnapshot(graph, ['root']);

    expect(snapshot.schemaVersion).toBe(4);
    expect(snapshot.nodes[0]?.components).toMatchObject({
      themeOverrides: { overrides: { scheme: 'dark' } },
      valueSources: graph.getNode('root')?.components.valueSources,
      instanceOverrides: graph.getNode('root')?.components.instanceOverrides,
    });
    expect(snapshot.nodes[0]?.components).not.toHaveProperty('variableModeOverrides');
    expect(snapshot).not.toHaveProperty('propertySourceDiagnostics');
    expect(
      decodeNativeSceneSnapshot(snapshot).getNode('root')?.components,
    ).toMatchObject({
      variableModeOverrides: { overrides: { scheme: 'dark' } },
      valueSources: graph.getNode('root')?.components.valueSources,
      instanceOverrides: graph.getNode('root')?.components.instanceOverrides,
    });
    expect(() => decodeNativeSceneSnapshot({
      ...snapshot,
      nodes: snapshot.nodes.map((snapshotNode) => ({
        ...snapshotNode,
        components: {
          ...snapshotNode.components,
          variableModeOverrides: { overrides: { scheme: 'dark' } },
        },
      })),
    })).toThrow(/variableModeOverrides/);
  });
  it('checks the native node cap before inspecting or allocating the clone array', () => {
    const nodeOwnKeys = vi.fn(() => {
      throw new Error('node entries must not be inspected');
    });
    const nodes = new Proxy(new Array(10_001), { ownKeys: nodeOwnKeys });
    const NativeArray = globalThis.Array;
    const matchingAllocations = vi.fn();
    const InstrumentedArray = new Proxy(NativeArray, {
      construct: (target, argumentsList, newTarget) => {
        if (argumentsList.length === 1 && argumentsList[0] === 10_001) {
          matchingAllocations();
        }
        return Reflect.construct(target, argumentsList, newTarget);
      },
    });
    vi.stubGlobal('Array', InstrumentedArray);
    try {
      expect(() =>
        parseNativeSceneSnapshot({ schemaVersion: 1, nodes, rootIds: [] }),
      ).toThrow(/too many nodes/i);
      expect(nodeOwnKeys).not.toHaveBeenCalled();
      expect(matchingAllocations).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal('Array', NativeArray);
    }
  });

  it('validates and returns one captured view of a shape-shifting snapshot', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'root'));
    const expected = encodeNativeSceneSnapshot(graph, ['root']);
    const mutable = JSON.parse(JSON.stringify(expected));
    let rootReads = 0;
    const shifting = new Proxy(mutable, {
      get: (target, key, receiver) => {
        if (key === 'rootIds' && ++rootReads >= 4) return ['foreign'];
        return Reflect.get(target, key, receiver);
      },
    });

    const parsed = parseNativeSceneSnapshot(shifting);

    expect(parsed.rootIds).toEqual(['root']);
  });
  it('encodes and decodes an empty graph', () => {
    const graph = createStandaloneSceneGraph();
    const snapshot = encodeNativeSceneSnapshot(graph, []);

    expect(snapshot).toEqual({ schemaVersion: 4, nodes: [], rootIds: [] });
    expect(hashNativeSceneSnapshot(snapshot)).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect([...decodeNativeSceneSnapshot(snapshot).getAllNodes()]).toEqual([]);
  });

  it.each([
    ['rotation', 41, { rotation: 41, skew: -13 }],
    ['skew', 22, { rotation: 17, skew: 22 }],
  ] as const)(
    'round-trips both transform basis fields after a partial %s update',
    (field, value, expected) => {
      const graph = createStandaloneSceneGraph();
      const source = node('rect', 'basis', {
        transform: { x: 1, y: 2, width: 30, height: 40, rotation: 17, skew: -13 },
      });
      graph.addNode(source);
      graph.updateComponent(source.id, 'transform', { [field]: value });

      const snapshot = encodeNativeSceneSnapshot(graph, [source.id]);
      const decoded = decodeNativeSceneSnapshot(snapshot);

      expect(snapshot.nodes[0]?.components.transform).toMatchObject(expected);
      expect(decoded.getNode(source.id)?.components.transform).toMatchObject(expected);
    },
  );

  it('preserves explicit multi-root order and nested fractional-index order', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'a'));
    graph.addNode(node('frame', 'b'), null, 0);
    graph.addNode(node('rect', 'late'), 'a');
    graph.addNode(node('ellipse', 'early'), 'a', 0);

    const snapshot = encodeNativeSceneSnapshot(graph, ['a', 'b']);

    expect(snapshot.nodes.map(({ id }) => id)).toEqual([
      'a',
      'early',
      'late',
      'b',
    ]);
    const decoded = decodeNativeSceneSnapshot(snapshot);
    expect(decoded.getRootIds()).toEqual(['a', 'b']);
    expect(decoded.getChildIds('a')).toEqual(['early', 'late']);
    expect(
      decoded.getChildEntries('a').every(({ index }) => index.length > 0),
    ).toBe(true);
  });

  it('round-trips every component used by the locked capability profile', () => {
    const graph = createStandaloneSceneGraph();
    const frame = node('frame', 'frame', {
      transform: {
        x: 10,
        y: 20,
        width: 640,
        height: 480,
        rotation: 15,
        flipHorizontal: true,
      },
      appearance: { opacity: 0.75, blendMode: 'multiply' },
      fills: {
        fills: [
          {
            referenceId: 'fill-ref',
            paint: {
              type: 'linear-gradient',
              stops: [
                { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
              ],
              angle: 45,
              transform: [1, 0.1, 0.2, -0.1, 1, 0.3],
            },
            opacity: 0.8,
            visible: true,
            blendMode: 'screen',
          },
        ],
      },
      strokes: {
        strokes: [
          {
            referenceId: 'stroke-ref',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            weight: { kind: 'uniform', value: 2 },
            opacity: 1,
            position: 'inside',
            visible: true,
            blendMode: 'overlay',
            dashPattern: [4, 2],
            dashCap: 'round',
            dashOffset: 1,
          },
        ],
      },
      effects: {
        effects: [
          {
            referenceId: 'effect-ref',
            type: 'dropShadow',
            visible: true,
            radius: 12,
            spread: 2,
            offset: { x: 2, y: 4 },
            color: { r: 0, g: 0, b: 0, a: 0.25 },
            blendMode: 'multiply',
          },
        ],
      },
      cornerRadius: {
        cornerRadius: perCornerValue({
          topLeft: 1,
          topRight: 2,
          bottomRight: 3,
          bottomLeft: 4,
        }),
      },
      cornerSmoothing: { cornerSmoothing: 0.4 },
      children: {
        clipContent: true,
        layout: {
          mode: 'horizontal',
          primaryAxisAlign: 'space-between',
          crossAxisAlign: 'center',
          paddingTop: 8,
          paddingRight: 9,
          paddingBottom: 10,
          paddingLeft: 11,
          gap: 12,
          itemReverseZIndex: false,
          widthSizing: 'fixed',
          heightSizing: 'hug',
          wrap: true,
        },
      },
      constraints: { horizontal: 'stretch', vertical: 'center' },
      layoutGrids: {
        grids: [
          {
            pattern: 'columns',
            visible: true,
            color: { r: 1, g: 0, b: 0, a: 0.1 },
            count: 12,
            size: 48,
            gutter: 16,
            margin: 24,
            alignment: 'stretch',
          },
        ],
      },
      valueSources: {
        sources: { 'fills.fill-ref.color': { source: '{brand.primary}' } },
      },
      variableModeOverrides: { overrides: { theme: 'dark' } },
      exportSettings: {
        settings: [
          {
            format: 'png',
            scale: 2,
            suffix: '@2x',
            contentsOnly: true,
            limits: { maxBytes: 1024, maxPixels: 4096, maxMs: 5000 },
          },
        ],
      },
    });
    graph.addNode(frame);
    graph.addNode(
      node('image', 'image', {
        image: {
          src: 'sha256:image-bytes',
          fit: 'tile',
          adjustments: {
            exposure: 0.1,
            contrast: -0.2,
            saturation: 0.3,
            temperature: -0.4,
            tint: 0.5,
            highlights: -0.6,
            shadows: 0.7,
          },
          cropTransform: [1, 0, 0, 0, 1, 0],
          tileScale: 1.5,
        },
        layoutChild: {
          sizingAlongPrimary: 'fill',
          sizingAlongCross: 'fixed',
          isAbsolute: false,
          alignSelf: 'center',
          primaryGrow: 1,
          minWidth: 20,
          maxWidth: 400,
          minHeight: 10,
          maxHeight: 300,
        },
      }),
      'frame',
    );
    graph.addNode(
      node('path', 'path', {
        points: {
          points: [
            [0, 0],
            [10, 20],
          ],
        },
        arrowheads: {
          startArrowhead: 'circle',
          endArrowhead: 'arrow',
        },
        path: {
          fillRule: 'evenodd',
          subPaths: [
            {
              closed: true,
              vertices: [
                {
                  x: 0,
                  y: 0,
                  handleIn: null,
                  handleOut: { x: 5, y: 0 },
                  vertexType: 'disconnected',
                },
                {
                  x: 10,
                  y: 10,
                  handleIn: { x: 5, y: 10 },
                  handleOut: null,
                  vertexType: 'asymmetric',
                },
              ],
            },
          ],
        },
      }),
      'frame',
    );

    const snapshot = encodeNativeSceneSnapshot(graph, ['frame']);
    const decoded = decodeNativeSceneSnapshot(snapshot);

    expect(encodeNativeSceneSnapshot(decoded, ['frame'])).toEqual(snapshot);
    expect(decoded.getNode('image')?.components.image?.src).toBe(
      'sha256:image-bytes',
    );
    expect(decoded.getNode('path')?.components.path?.fillRule).toBe('evenodd');
  });

  it.each([
    ['variant', ['set', 'variant', 'bound-child']],
    ['bound-child', ['bound-child', 'set', 'variant']],
  ] as const)(
    'includes only the component-property definition owner when selecting %s directly',
    (selectedId, expectedIds) => {
      const graph = createStandaloneSceneGraph();
      graph.addNode(
        node('frame', 'set', {
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
          componentPropertyDefs: {
            definitions: [
              {
                id: 'visible',
                name: 'Visible',
                type: 'boolean',
                defaultValue: true,
              },
            ],
          },
        }),
      );
      graph.addNode(
        node('frame', 'variant', { componentVariant: { coordinates: {} } }),
        'set',
      );
      graph.addNode(
        node('rect', 'bound-child', {
          componentPropertyRefs: { visible: 'visible' },
        }),
        'variant',
      );
      graph.addNode(node('frame', 'unrelated'));

      const snapshot = encodeNativeSceneSnapshot(graph, [selectedId]);

      expect(snapshot.nodes.map(({ id }) => id)).toEqual(expectedIds);
      expect(
        encodeNativeSceneSnapshot(
          decodeNativeSceneSnapshot(snapshot),
          snapshot.rootIds,
        ),
      ).toEqual(snapshot);
    },
  );

  it('re-encodes every direct selected-root role after decoding', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('rect', 'ordinary'));
    graph.addNode(
      node('frame', 'set', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        componentPropertyDefs: {
          definitions: [
            {
              id: 'set-visible',
              name: 'Visible',
              type: 'boolean',
              defaultValue: true,
            },
          ],
        },
      }),
    );
    graph.addNode(
      node('frame', 'variant', { componentVariant: { coordinates: {} } }),
      'set',
    );
    graph.addNode(
      node('rect', 'variant-bound', {
        componentPropertyRefs: { visible: 'set-visible' },
      }),
      'variant',
    );
    graph.addNode(
      node('frame', 'instance', {
        instance: { componentSetId: 'set', variantId: 'variant' },
      }),
    );

    for (const selectedId of [
      'ordinary',
      'set',
      'variant',
      'variant-bound',
      'instance',
    ]) {
      const snapshot = encodeNativeSceneSnapshot(graph, [selectedId]);
      expect(
        encodeNativeSceneSnapshot(
          decodeNativeSceneSnapshot(snapshot),
          snapshot.rootIds,
        ),
      ).toEqual(snapshot);
    }
  });

  it('round-trips a selected variant together with an instance using it', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('frame', 'set', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
    );
    graph.addNode(
      node('frame', 'other-variant', { componentVariant: { coordinates: {} } }),
      'set',
    );
    graph.addNode(
      node('frame', 'variant', { componentVariant: { coordinates: {} } }),
      'set',
    );
    graph.addNode(
      node('frame', 'instance', {
        instance: { componentSetId: 'set', variantId: 'variant' },
      }),
    );

    const snapshot = encodeNativeSceneSnapshot(graph, ['variant', 'instance']);

    expect(snapshot.rootIds).toEqual(['variant', 'instance']);
    expect(snapshot.nodes.map(({ id }) => id)).toEqual([
      'set',
      'other-variant',
      'variant',
      'instance',
    ]);
    expect(snapshot.nodes.find(({ id }) => id === 'variant')?.parentId).toBe(
      'set',
    );
    const decoded = decodeNativeSceneSnapshot(snapshot);
    expect(decoded.getChildIds('set')).toEqual(['other-variant', 'variant']);
    expect(encodeNativeSceneSnapshot(decoded, snapshot.rootIds)).toEqual(
      snapshot,
    );
  });

  it('preserves a selected variant nested inside an ancestor component dependency', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('frame', 'outer-set', {
        componentSet: { defaultVariantId: 'outer-variant', variantAxes: [] },
      }),
    );
    graph.addNode(
      node('frame', 'outer-variant', { componentVariant: { coordinates: {} } }),
      'outer-set',
    );
    graph.addNode(
      node('frame', 'set', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      'outer-variant',
    );
    graph.addNode(
      node('frame', 'other-variant', { componentVariant: { coordinates: {} } }),
      'set',
    );
    graph.addNode(
      node('frame', 'variant', { componentVariant: { coordinates: {} } }),
      'set',
    );
    graph.addNode(
      node('frame', 'outer-instance', {
        instance: {
          componentSetId: 'outer-set',
          variantId: 'outer-variant',
        },
      }),
    );
    graph.addNode(
      node('frame', 'set-instance', {
        instance: { componentSetId: 'set', variantId: 'variant' },
      }),
    );
    graph.addNode(node('frame', 'unrelated'));

    const snapshot = encodeNativeSceneSnapshot(graph, [
      'variant',
      'outer-instance',
      'set-instance',
    ]);

    expect(snapshot.rootIds).toEqual([
      'variant',
      'outer-instance',
      'set-instance',
    ]);
    expect(snapshot.nodes.map(({ id }) => id)).toEqual([
      'outer-set',
      'outer-variant',
      'set',
      'other-variant',
      'variant',
      'outer-instance',
      'set-instance',
    ]);
    expect(new Set(snapshot.nodes.map(({ id }) => id)).size).toBe(
      snapshot.nodes.length,
    );
    expect(snapshot.nodes.some(({ id }) => id === 'unrelated')).toBe(false);
    expect(snapshot.nodes.find(({ id }) => id === 'set')?.parentId).toBe(
      'outer-variant',
    );
    expect(snapshot.nodes.find(({ id }) => id === 'variant')?.parentId).toBe(
      'set',
    );

    const decoded = decodeNativeSceneSnapshot(snapshot);
    expect(decoded.getParent('set')?.id).toBe('outer-variant');
    expect(decoded.getParent('variant')?.id).toBe('set');
    expect(decoded.getChildIds('set')).toEqual(['other-variant', 'variant']);
    expect(encodeNativeSceneSnapshot(decoded, snapshot.rootIds)).toEqual(
      snapshot,
    );
  });

  it.each([
    [
      'variant before ordinary',
      'ordinary before set',
      ['variant', 'ordinary', 'outer-instance'],
      true,
    ],
    [
      'variant before ordinary',
      'ordinary after set',
      ['variant', 'ordinary', 'outer-instance'],
      false,
    ],
    [
      'ordinary before variant',
      'ordinary before set',
      ['ordinary', 'variant', 'outer-instance'],
      true,
    ],
    [
      'ordinary before variant',
      'ordinary after set',
      ['ordinary', 'variant', 'outer-instance'],
      false,
    ],
  ] as const)(
    'keeps selected roots detached with %s and %s',
    (_rootOrder, _siblingPosition, rootIds, ordinaryBeforeSet) => {
      const graph = createStandaloneSceneGraph();
      graph.addNode(
        node('frame', 'outer-set', {
          componentSet: { defaultVariantId: 'outer-variant', variantAxes: [] },
        }),
      );
      graph.addNode(
        node('frame', 'outer-variant', {
          componentVariant: { coordinates: {} },
        }),
        'outer-set',
      );
      if (ordinaryBeforeSet)
        graph.addNode(node('rect', 'ordinary'), 'outer-variant');
      graph.addNode(
        node('frame', 'set', {
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        }),
        'outer-variant',
      );
      graph.addNode(
        node('frame', 'other-variant', {
          componentVariant: { coordinates: {} },
        }),
        'set',
      );
      graph.addNode(
        node('frame', 'variant', { componentVariant: { coordinates: {} } }),
        'set',
      );
      if (!ordinaryBeforeSet)
        graph.addNode(node('rect', 'ordinary'), 'outer-variant');
      graph.addNode(
        node('frame', 'outer-instance', {
          instance: {
            componentSetId: 'outer-set',
            variantId: 'outer-variant',
          },
        }),
      );
      graph.addNode(node('frame', 'unrelated'));

      const snapshot = encodeNativeSceneSnapshot(graph, rootIds);

      expect(snapshot.rootIds).toEqual(rootIds);
      expect(snapshot.nodes.map(({ id }) => id)).toEqual(
        rootIds[0] === 'variant'
          ? [
              'outer-set',
              'outer-variant',
              'set',
              'other-variant',
              'variant',
              'ordinary',
              'outer-instance',
            ]
          : [
              'ordinary',
              'outer-set',
              'outer-variant',
              'set',
              'other-variant',
              'variant',
              'outer-instance',
            ],
      );
      expect(new Set(snapshot.nodes.map(({ id }) => id)).size).toBe(
        snapshot.nodes.length,
      );
      expect(snapshot.nodes.some(({ id }) => id === 'unrelated')).toBe(false);
      expect(snapshot.nodes.find(({ id }) => id === 'ordinary')?.parentId).toBe(
        null,
      );
      expect(snapshot.nodes.find(({ id }) => id === 'variant')?.parentId).toBe(
        'set',
      );

      const decoded = decodeNativeSceneSnapshot(snapshot);
      expect(decoded.getParent('ordinary')).toBeNull();
      expect(decoded.getChildIds('outer-variant')).toEqual(['set']);
      expect(decoded.getChildIds('set')).toEqual(['other-variant', 'variant']);
      expect(encodeNativeSceneSnapshot(decoded, rootIds)).toEqual(snapshot);
    },
  );

  it('rejects a selected component that falsely claims component-set membership', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('frame', 'set', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
    );
    graph.addNode(
      node('frame', 'variant', { componentVariant: { coordinates: {} } }),
      'set',
    );
    graph.addNode(
      node('frame', 'instance', {
        instance: { componentSetId: 'set', variantId: 'variant' },
      }),
    );
    graph.addNode(
      node('frame', 'other-set', {
        componentSet: { defaultVariantId: 'impostor', variantAxes: [] },
      }),
    );
    graph.addNode(
      node('frame', 'impostor', { componentVariant: { coordinates: {} } }),
      'other-set',
    );
    const snapshot = JSON.parse(
      JSON.stringify(
        encodeNativeSceneSnapshot(graph, ['instance', 'other-set']),
      ),
    );
    const byId = (id: string) =>
      snapshot.nodes.find((candidate: { id: string }) => candidate.id === id);
    byId('set').components.componentSet.defaultVariantId = 'impostor';
    byId('instance').components.instance.variantId = 'impostor';

    expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(
      /member|variant/i,
    );
  });

  it('extracts and hydrates paragraphs, lists, and marks without aliasing text JSON', () => {
    const graph = createStandaloneSceneGraph();
    const text = node('text', 'text');
    text.components.text!.doc = buildTextListDocFragment(
      [
        {
          attrs: { textAlign: 'center' },
          runs: [
            {
              text: 'Title',
              marks: [{ type: 'fontWeight', attrs: { value: 700 } }],
            },
          ],
        },
        {
          runs: [
            {
              text: 'Item',
              marks: [{ type: 'color', attrs: { value: '#ff0000' } }],
            },
          ],
        },
      ],
      [
        { type: 'plain', level: 0 },
        { type: 'unordered', level: 0 },
      ],
    );
    graph.addNode(text);

    const snapshot = encodeNativeSceneSnapshot(graph, ['text']);
    const decoded = decodeNativeSceneSnapshot(snapshot);
    const independentlyDecoded = decodeNativeSceneSnapshot(snapshot);
    const decodedDoc = decoded.getNode('text')!.components.text!.doc;

    expect(textFragmentToPmJson(decodedDoc)).toEqual(
      snapshot.nodes[0]!.components.text!.doc,
    );
    expect(decodedDoc).not.toBe(text.components.text!.doc);
    expect(decodedDoc).not.toBe(
      independentlyDecoded.getNode('text')!.components.text!.doc,
    );
    decoded.getNode('text')!.components.transform.x = 999;
    expect(canonicalizeNativeSceneSnapshot(snapshot)).not.toContain('999');
  });

  it.each([
    [
      'omitted default paragraph attrs',
      (doc: MutableMarkedTextDoc) => {
        delete doc.content[0].attrs.textAlign;
      },
    ],
    [
      'non-canonical mark order',
      (doc: MutableMarkedTextDoc) => {
        doc.content[0].content[0].marks.reverse();
      },
    ],
    [
      'duplicate marks',
      (doc: MutableMarkedTextDoc) => {
        const marks = doc.content[0].content[0].marks;
        const firstMark = marks[0]!;
        marks.push({ ...firstMark, attrs: { ...firstMark.attrs } });
      },
    ],
  ])('rejects ProseMirror JSON with %s', (_label, mutate) => {
    const graph = createStandaloneSceneGraph();
    const text = node('text', 'text');
    text.components.text!.doc = buildTextListDocFragment(
      [
        {
          runs: [
            {
              text: 'Canonical',
              marks: [
                { type: 'color', attrs: { value: '#ff0000' } },
                { type: 'fontWeight', attrs: { value: 700 } },
              ],
            },
          ],
        },
      ],
      [{ type: 'plain', level: 0 }],
    );
    graph.addNode(text);
    const snapshot = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['text'])),
    );
    const doc = snapshot.nodes[0].components.text.doc;
    expect(doc.content[0].content[0].marks).toHaveLength(2);
    mutate(doc);

    expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(/canonical/i);
  });

  it('includes child and referenced component-definition closure exactly once', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'screen'));
    graph.addNode(
      node('frame', 'button-set', {
        componentSet: { defaultVariantId: 'button', variantAxes: [] },
        componentPropertyDefs: {
          definitions: [
            {
              id: 'icon-swap',
              name: 'Icon',
              type: 'instanceSwap',
              defaultValue: 'default-icon-set',
            },
          ],
        },
      }),
    );
    graph.addNode(
      node('frame', 'button', { componentVariant: { coordinates: {} } }),
      'button-set',
    );
    graph.addNode(node('rect', 'button-bg'), 'button');
    graph.addNode(
      node('frame', 'instance', {
        instance: {
          componentSetId: 'button-set',
          variantId: 'button',
        },
        componentProperties: { values: { 'icon-swap': 'swapped-icon-set' } },
      }),
      'screen',
    );
    graph.addNode(
      node('frame', 'default-icon-set', {
        componentSet: { defaultVariantId: 'default-icon', variantAxes: [] },
      }),
    );
    graph.addNode(
      node('frame', 'default-icon', { componentVariant: { coordinates: {} } }),
      'default-icon-set',
    );
    graph.addNode(
      node('frame', 'swapped-icon-set', {
        componentSet: { defaultVariantId: 'swapped-icon', variantAxes: [] },
      }),
    );
    graph.addNode(
      node('frame', 'swapped-icon', { componentVariant: { coordinates: {} } }),
      'swapped-icon-set',
    );

    const snapshot = encodeNativeSceneSnapshot(graph, ['screen']);

    expect(snapshot.rootIds).toEqual(['screen']);
    expect(snapshot.nodes.map(({ id }) => id)).toEqual([
      'screen',
      'instance',
      'button-set',
      'button',
      'button-bg',
      'default-icon-set',
      'default-icon',
      'swapped-icon-set',
      'swapped-icon',
    ]);
    expect(new Set(snapshot.nodes.map(({ id }) => id)).size).toBe(
      snapshot.nodes.length,
    );
    expect(
      snapshot.nodes.find(({ id }) => id === 'button-set')?.parentId,
    ).toBeNull();
  });

  it('rejects detached ancestors and siblings outside the exact encoded dependency closure', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'screen'));
    graph.addNode(
      node('frame', 'instance', {
        instance: { componentSetId: 'set', variantId: 'variant' },
      }),
      'screen',
    );
    graph.addNode(
      node('frame', 'set', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
    );
    graph.addNode(
      node('frame', 'variant', { componentVariant: { coordinates: {} } }),
      'set',
    );

    const snapshot = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['screen'])),
    );
    const setIndex = snapshot.nodes.findIndex(
      ({ id }: { id: string }) => id === 'set',
    );
    snapshot.nodes[setIndex].parentId = 'extra-ancestor';
    snapshot.nodes.splice(setIndex, 0, {
      ...snapshot.nodes[0],
      id: 'extra-ancestor',
      name: 'extra-ancestor',
      parentId: null,
      components: node('frame', 'extra-ancestor').components,
    });
    snapshot.nodes.push({
      ...snapshot.nodes[0],
      id: 'extra-sibling',
      name: 'extra-sibling',
      parentId: 'extra-ancestor',
      components: node('rect', 'extra-sibling').components,
    });

    expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(
      /closure|unreferenced/i,
    );
  });

  it('round-trips explicit variant axes without deriving state from names', () => {
    const graph = createStandaloneSceneGraph();
    const sizeAxisId = variantAxisId('axis-size');
    graph.addNode(
      node('frame', 'set', {
        componentSet: {
          defaultVariantId: 'small',
          variantAxes: [
            {
              id: sizeAxisId,
              name: 'Size',
              values: ['Small', 'Large'],
              defaultValue: 'Small',
            },
          ],
        },
      }),
    );
    graph.addNode(
      node('frame', 'small', {
        componentVariant: { coordinates: { [sizeAxisId]: 'Small' } },
      }),
      'set',
    );
    graph.getNode('small')!.name = 'Renamed default';
    graph.addNode(
      node('frame', 'large', {
        componentVariant: { coordinates: { [sizeAxisId]: 'Large' } },
      }),
      'set',
    );
    graph.getNode('large')!.name = 'Anything';
    graph.addNode(
      node('frame', 'instance', {
        instance: { componentSetId: 'set', variantId: 'large' },
      }),
    );

    const snapshot = encodeNativeSceneSnapshot(graph, ['instance']);
    expect(
      encodeNativeSceneSnapshot(
        decodeNativeSceneSnapshot(snapshot),
        snapshot.rootIds,
      ),
    ).toEqual(snapshot);
  });

  it.each([
    ['unknown version', { schemaVersion: 1, nodes: [], rootIds: [] }],
    [
      'duplicate id',
      {
        schemaVersion: 4,
        rootIds: ['a'],
        nodes: [
          {
            id: 'a',
            type: 'rect',
            name: 'a',
            parentId: null,
            components: node('rect', 'x').components,
          },
          {
            id: 'a',
            type: 'rect',
            name: 'a',
            parentId: null,
            components: node('rect', 'y').components,
          },
        ],
      },
    ],
    [
      'missing parent',
      {
        schemaVersion: 4,
        rootIds: [],
        nodes: [
          {
            id: 'a',
            type: 'rect',
            name: 'a',
            parentId: 'missing',
            components: node('rect', 'x').components,
          },
        ],
      },
    ],
  ])('rejects %s', (_label, malformed) => {
    expect(() => decodeNativeSceneSnapshot(malformed as never)).toThrow();
  });

  it('carries a corner radius as the discriminated union and rejects the legacy tuple and scalar', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('rect', 'root', { cornerRadius: { cornerRadius: uniformValue(6) } }),
    );

    const decoded = decodeNativeSceneSnapshot(
      JSON.parse(JSON.stringify(encodeNativeSceneSnapshot(graph, ['root']))),
    );
    expect(
      decoded.getNode('root')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(6));

    const encode = () =>
      JSON.parse(JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])));

    // The pre-`CornerValue` document model stored a bare number or a
    // `[topLeft, topRight, bottomRight, bottomLeft]` tuple. Neither is a
    // compatibility path — a snapshot carries the union or it is rejected.
    const legacyTuple = encode();
    legacyTuple.nodes[0].components.cornerRadius = { cornerRadius: [1, 2, 3, 4] };
    expect(() => decodeNativeSceneSnapshot(legacyTuple)).toThrow(
      /cornerRadius must be an object/i,
    );

    const legacyScalar = encode();
    legacyScalar.nodes[0].components.cornerRadius = { cornerRadius: 4 };
    expect(() => decodeNativeSceneSnapshot(legacyScalar)).toThrow(
      /cornerRadius must be an object/i,
    );

    const unknownCorner = encode();
    unknownCorner.nodes[0].components.cornerRadius = {
      cornerRadius: {
        kind: 'per-corner',
        values: { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4, top: 5 },
      },
    };
    expect(() => decodeNativeSceneSnapshot(unknownCorner)).toThrow(
      /values contains unknown field "top"/i,
    );

    const missingCorner = encode();
    missingCorner.nodes[0].components.cornerRadius = {
      cornerRadius: {
        kind: 'per-corner',
        values: { topLeft: 1, topRight: 2, bottomRight: 3 },
      },
    };
    expect(() => decodeNativeSceneSnapshot(missingCorner)).toThrow(
      /values\.bottomLeft is required/i,
    );
  });

  it('carries per-instruction export resource limits and rejects unknown ceilings', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('rect', 'root', {
        exportSettings: {
          settings: [
            {
              format: 'png',
              scale: 1,
              suffix: '',
              limits: { maxPixels: 2048 },
            },
          ],
        },
      }),
    );

    const decoded = decodeNativeSceneSnapshot(
      JSON.parse(JSON.stringify(encodeNativeSceneSnapshot(graph, ['root']))),
    );
    expect(
      decoded.getNode('root')?.components.exportSettings?.settings[0]?.limits,
    ).toEqual({ maxPixels: 2048 });

    const unknownLimit = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    unknownLimit.nodes[0].components.exportSettings.settings[0].limits = {
      maxPixels: 2048,
      maxFrames: 3,
    };
    expect(() => decodeNativeSceneSnapshot(unknownLimit)).toThrow(
      /limits contains unknown field "maxFrames"/i,
    );
  });

  it('rejects a cross-axis alignSelf outside the narrowed member set', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('rect', 'root', {
        layoutChild: {
          sizingAlongPrimary: 'fixed',
          sizingAlongCross: 'fixed',
          isAbsolute: false,
          alignSelf: 'max',
        },
      }),
    );
    expect(() =>
      decodeNativeSceneSnapshot(
        JSON.parse(JSON.stringify(encodeNativeSceneSnapshot(graph, ['root']))),
      ),
    ).not.toThrow();

    // `stretch` is `sizingAlongCross: 'fill'` and `baseline` is a parent-level
    // mode; neither is a member, so neither may sneak in over the wire.
    for (const rejected of ['stretch', 'baseline', 'start']) {
      const tampered = JSON.parse(
        JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
      );
      tampered.nodes[0].components.layoutChild.alignSelf = rejected;
      expect(() => decodeNativeSceneSnapshot(tampered)).toThrow(
        /alignSelf is invalid/i,
      );
    }
  });

  it('rejects unrelated detached nodes and structurally malformed components', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('rect', 'root'));
    const snapshot = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    snapshot.nodes.push({
      ...snapshot.nodes[0],
      id: 'unrelated',
      name: 'unrelated',
    });
    expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(/unreferenced/i);

    const malformedFill = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    malformedFill.nodes[0].components.fills = { fills: [{}] };
    expect(() => decodeNativeSceneSnapshot(malformedFill)).toThrow(
      /paint.*required/i,
    );

    const malformedGradient = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    malformedGradient.nodes[0].components.fills = {
      fills: [
        {
          paint: {
            type: 'angular-gradient',
            stops: [],
            center: { x: 0.5, y: 0.5 },
          },
          opacity: 1,
          visible: true,
        },
      ],
    };
    expect(() => decodeNativeSceneSnapshot(malformedGradient)).toThrow(
      /angle.*required/i,
    );

    const outOfRangeColor = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    outOfRangeColor.nodes[0].components.fills = {
      fills: [
        {
          paint: {
            type: 'solid',
            color: { r: 1.01, g: 0, b: 0, a: 1 },
          },
          opacity: 1,
          visible: true,
        },
      ],
    };
    expect(() => decodeNativeSceneSnapshot(outOfRangeColor)).toThrow(
      /color|range|r/i,
    );

    const nonCanonicalStops = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    nonCanonicalStops.nodes[0].components.fills = {
      fills: [
        {
          paint: {
            type: 'linear-gradient',
            stops: [
              { position: 0.75, color: { r: 1, g: 0, b: 0, a: 1 } },
              { position: 0.25, color: { r: 0, g: 0, b: 1, a: 1 } },
            ],
            angle: 0,
          },
          opacity: 1,
          visible: true,
        },
      ],
    };
    expect(() => decodeNativeSceneSnapshot(nonCanonicalStops)).toThrow(
      /stop|position|order|ascending/i,
    );

    const textGraph = createStandaloneSceneGraph();
    const text = node('text', 'text');
    text.components.text!.doc = buildTextListDocFragment(
      [
        {
          runs: [
            {
              text: 'Invalid style',
              marks: [{ type: 'fontStyle', attrs: { value: 'italic' } }],
            },
          ],
        },
      ],
      [],
    );
    textGraph.addNode(text);
    const malformedMark = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(textGraph, ['text'])),
    );
    malformedMark.nodes[0].components.text.doc.content[0].content[0].marks[0].attrs.value =
      'oblique';
    expect(() => decodeNativeSceneSnapshot(malformedMark)).toThrow(
      /fontStyle|value/i,
    );
  });
});
