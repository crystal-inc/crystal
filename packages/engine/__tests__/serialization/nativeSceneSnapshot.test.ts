const RED_FILLS = [
  {
    referenceId: 'text-fill',
    paint: { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
    opacity: 1,
    visible: true,
  },
];
import { describe, expect, it, vi } from 'vitest';
import { perCornerValue, uniformValue } from '@repo/shared';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout';
import {
  buildTextListDocFragment,
  buildTextDocFragment,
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
  encodeRenderableNativeSceneSnapshot,
  hashNativeSceneSnapshot,
  parseNativeSceneSnapshot,
} from '../../src/serialization';
import {
  componentLayerId,
  variantAxisId,
  type VariantAxis,
  type VariantAxisId,
} from '../../src/scene';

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
  it('encodes paths already stored without optional vertex fields', () => {
    const graph = createStandaloneSceneGraph();
    const legacy = node('path', 'connector', {
      path: {
        fillRule: 'evenodd',
        subPaths: [
          {
            closed: false,
            vertices: [
              {
                x: 0,
                y: 0,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
              {
                x: 20,
                y: 30,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
            ],
          },
        ],
      },
    });
    const vertex = legacy.components.path!.subPaths[0]!.vertices[0]!;
    Reflect.deleteProperty(vertex, 'handleIn');
    Reflect.deleteProperty(vertex, 'handleOut');
    Reflect.deleteProperty(vertex, 'vertexType');
    graph.addNode(legacy);

    const snapshot = encodeNativeSceneSnapshot(graph, ['connector']);
    expect(snapshot.nodes[0]!.components.path).toEqual({
      fillRule: 'evenodd',
      subPaths: [
        {
          closed: false,
          vertices: [
            {
              x: 0,
              y: 0,
              handleIn: null,
              handleOut: null,
              vertexType: 'straight',
            },
            {
              x: 20,
              y: 30,
              handleIn: null,
              handleOut: null,
              vertexType: 'straight',
            },
          ],
        },
      ],
    });
    expect(
      graph.getNode('connector')?.components.path?.subPaths[0]?.vertices[0],
    ).toEqual({ x: 0, y: 0 });
  });

  it('rejects the legacy V3 discriminator without a compatibility reader', () => {
    expect(() =>
      parseNativeSceneSnapshot({ schemaVersion: 3, nodes: [], rootIds: [] }),
    ).toThrow('Unsupported native scene snapshot schemaVersion');
  });
  it('uses canonical Theme overrides and preserves node and instance Token sources exactly', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('frame', 'set', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
    );
    graph.addNode(
      node('frame', 'variant', {
        componentVariant: { coordinates: {} },
      }),
      'set',
    );
    graph.addNode(
      node('rect', 'layer', {
        componentLayer: { id: componentLayerId('card-layer') },
      }),
      'variant',
    );
    graph.addNode(
      node('frame', 'root', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        valueSources: {
          sources: {
            'fill:fill-ref:paint': {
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
        themeOverrides: { overrides: { scheme: 'dark' } },
        instanceOverrides: {
          properties: [
            {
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
            },
          ],
        },
      }),
    );

    const snapshot = encodeNativeSceneSnapshot(graph, ['root']);

    expect(snapshot.schemaVersion).toBe(4);
    expect(snapshot.nodes[0]?.components).toMatchObject({
      themeOverrides: { overrides: { scheme: 'dark' } },
      valueSources: graph.getNode('root')?.components.valueSources,
      instanceOverrides: graph.getNode('root')?.components.instanceOverrides,
    });
    expect(snapshot.nodes[0]?.components).not.toHaveProperty(
      'variableModeOverrides',
    );
    expect(snapshot).not.toHaveProperty('propertySourceDiagnostics');
    expect(
      decodeNativeSceneSnapshot(snapshot).getNode('root')?.components,
    ).toMatchObject({
      themeOverrides: { overrides: { scheme: 'dark' } },
      valueSources: graph.getNode('root')?.components.valueSources,
      instanceOverrides: graph.getNode('root')?.components.instanceOverrides,
    });
    expect(() =>
      decodeNativeSceneSnapshot({
        ...snapshot,
        nodes: snapshot.nodes.map((snapshotNode) => ({
          ...snapshotNode,
          components: {
            ...snapshotNode.components,
            variableModeOverrides: { overrides: { scheme: 'dark' } },
          },
        })),
      }),
    ).toThrow(/variableModeOverrides/);
  });
  it('[AL-PROBE-050/054] round-trips current Flex sizing and Auto Layout Token sources exactly', () => {
    const graph = createStandaloneSceneGraph();
    const layout = {
      ...DEFAULT_FLEX_LAYOUT,
      direction: 'horizontal' as const,
      distribution: { mode: 'packed' as const, gap: 12 },
      padding: { top: 4, right: 8, bottom: 4, left: 8 },
      sizing: { horizontal: 'hug' as const, vertical: 'fixed' as const },
    };
    const frame = node('frame', 'token-layout', {
      transform: { x: 0, y: 0, width: 48, height: 24, rotation: 0 },
      children: {
        flexLayout: layout,
      },
      valueSources: {
        sources: {
          'layout:gap': { source: '{layout.gap}' },
          'layout:paddingLeft': { source: '{layout.padding.horizontal}' },
          'transform:width': { source: '{layout.width}' },
          'transform:minWidth': { source: '{layout.min-width}' },
          'transform:maxWidth': { source: '{layout.max-width}' },
        },
      },
    });
    graph.addNode(frame);

    const snapshot = encodeNativeSceneSnapshot(graph, [frame.id]);
    const decoded = decodeNativeSceneSnapshot(snapshot).getNode(frame.id)!;

    expect(decoded.components.children).toMatchObject(
      frame.components.children!,
    );
    expect(decoded.components.valueSources).toEqual(
      frame.components.valueSources,
    );
    expect(
      encodeNativeSceneSnapshot(decodeNativeSceneSnapshot(snapshot), [
        frame.id,
      ]),
    ).toEqual(snapshot);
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

  it('reuses only snapshots certified by the codec across hash and render preflight', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('rect', 'root'));
    const encoded = encodeNativeSceneSnapshot(graph, ['root']);
    const foreign = Object.freeze({ ...encoded, rootIds: ['root'] });
    const certified = parseNativeSceneSnapshot(foreign);
    expect(certified).not.toBe(foreign);
    for (const snapshot of [certified, encoded]) {
      const owned = parseNativeSceneSnapshot(snapshot);
      expect(owned).not.toBe(snapshot);
      expect(Object.isFrozen(owned)).toBe(true);
      expect(owned.nodes).toBe(snapshot.nodes);
      expect(owned.rootIds).toBe(snapshot.rootIds);
    }
    const digest = hashNativeSceneSnapshot(certified);
    foreign.rootIds[0] = 'missing';
    expect(() => hashNativeSceneSnapshot(foreign)).toThrow();
    expect(hashNativeSceneSnapshot(certified)).toBe(digest);
  });

  it('round-trips both transform basis fields after independent partial writes', () => {
    const graph = createStandaloneSceneGraph();
    const cases = [
      { field: 'rotation', value: 41, expected: { rotation: 41, skew: -13 } },
      { field: 'skew', value: 22, expected: { rotation: 17, skew: 22 } },
    ] as const;
    for (const { field, value } of cases) {
      graph.addNode(
        node('rect', field, {
          transform: {
            x: 1,
            y: 2,
            width: 30,
            height: 40,
            rotation: 17,
            skew: -13,
          },
        }),
      );
      graph.updateComponent(field, 'transform', { [field]: value });
    }
    const snapshot = encodeNativeSceneSnapshot(
      graph,
      cases.map(({ field }) => field),
    );
    const decoded = decodeNativeSceneSnapshot(snapshot);
    for (const { field, expected } of cases) {
      expect(
        snapshot.nodes.find(({ id }) => id === field)?.components.transform,
      ).toMatchObject(expected);
      expect(decoded.getNode(field)?.components.transform).toMatchObject(
        expected,
      );
    }
  });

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
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'center' },
          distribution: { mode: 'between', gap: 12 },
          padding: { top: 8, right: 9, bottom: 10, left: 11 },
          wrap: true,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          strokesIncludedInLayout: true,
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
        sources: { 'fill:fill-ref:paint': { source: '{brand.primary}' } },
      },
      themeOverrides: { overrides: { tokenTheme: 'dark' } },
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
          sizing: { horizontal: 'fill', vertical: 'fixed' },
          participation: 'flow',
          bounds: {
            horizontal: { min: 20, max: 400 },
            vertical: { min: 10, max: 300 },
          },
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
        endpoints: {
          start: 'circle',
          end: 'arrow',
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

  it('encodes a component whose variants and properties came apart in a merge', () => {
    const state = variantAxisId('state');
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('frame', 'set', {
        componentSet: {
          defaultVariantId: 'base',
          variantAxes: [
            {
              id: state,
              name: 'State',
              values: ['Default', 'Focus'],
              defaultValue: 'Default',
            },
          ],
        },
      }),
    );
    const coordinatesById: Record<string, Record<string, string>> = {
      base: { state: 'Default' },
      unlisted: { state: 'Hover' },
      without: {},
      'removed-property': { state: 'Default', size: 'Large' },
    };
    for (const [id, coordinates] of Object.entries(coordinatesById))
      graph.addNode(
        node('frame', id, { componentVariant: { coordinates } }),
        'set',
      );

    const { nodes } = encodeNativeSceneSnapshot(graph, ['set']);

    const components = (id: string) =>
      nodes.find((candidate) => candidate.id === id)!.components;
    expect(components('set').componentSet!.variantAxes[0]!.values).toEqual([
      'Default',
      'Focus',
      'Hover',
    ]);
    expect(components('without').componentVariant).toEqual({
      coordinates: { state: 'Default' },
    });
    expect(components('removed-property').componentVariant).toEqual({
      coordinates: { state: 'Default' },
    });
  });

  it.each<
    [
      string,
      Readonly<Record<string, unknown>>,
      Readonly<Record<string, unknown>>,
      string?,
      string?,
    ]
  >([
    [
      'a property without a default, and a value for every variant',
      { [variantAxisId('state')]: 'Hover' },
      { values: ['Hover', 'Rest'] },
      'Rest',
    ],
    [
      'a default no variant has and the property does not list',
      { [variantAxisId('state')]: 'Hover' },
      { values: ['Hover', 'Rest'], defaultValue: 'Gone' },
      'Rest',
    ],
    [
      'a default the property lists and its default variant does not have',
      { [variantAxisId('state')]: 'Rest' },
      { values: ['Rest', 'Hover'], defaultValue: 'Hover' },
      'Rest',
      'Hover',
    ],
    ['a property without a default', {}, { values: ['Default'] }],
    ['a property that says no values at all', {}, {}],
    [
      'an empty value',
      { [variantAxisId('state')]: '' },
      { values: ['Default'], defaultValue: 'Default' },
    ],
    [
      'a value that is no text',
      { [variantAxisId('state')]: true },
      { values: ['Default'], defaultValue: 'Default' },
    ],
    ['a property that lists no values', {}, { defaultValue: 'Default' }],
    [
      'a property that says its values as booleans',
      { [variantAxisId('state')]: true },
      { values: [false, true], defaultValue: false },
      'Default',
      'false',
    ],
    [
      'a property whose list holds what is no text',
      { [variantAxisId('state')]: 'Default' },
      { values: ['Default', null, ''], defaultValue: 'Default' },
    ],
  ])(
    'draws a component with %s',
    (_, coordinates, property, base = 'Default', exported = base) => {
      const graph = createStandaloneSceneGraph();
      graph.addNode(node('frame', 'screen'));
      graph.addNode(node('rect', 'beside'), 'screen');
      graph.addNode(
        node('frame', 'set', {
          componentSet: {
            defaultVariantId: 'base',
            variantAxes: [
              {
                id: variantAxisId('state'),
                name: 'State',
                ...property,
              } as VariantAxis,
            ],
          },
        }),
        'screen',
      );
      graph.addNode(
        node('frame', 'base', {
          componentVariant: {
            coordinates: { [variantAxisId('state')]: base },
          },
        }),
        'set',
      );
      graph.addNode(
        node('frame', 'odd', {
          componentVariant: {
            coordinates: coordinates as Record<VariantAxisId, string>,
          },
        }),
        'set',
      );

      const { snapshot } = encodeRenderableNativeSceneSnapshot(graph, [
        'screen',
      ]);

      const drawn = snapshot.nodes.map(({ id }) => id);
      expect(drawn).toContain('beside');
      expect(drawn).toEqual(expect.arrayContaining(['set', 'base', 'odd']));
      const [axis] = snapshot.nodes.find(({ id }) => id === 'set')!.components
        .componentSet!.variantAxes;
      expect(axis!.defaultValue).toBe(exported);
    },
  );

  it('exports each variant with the properties of its own component', () => {
    const graph = createStandaloneSceneGraph();
    for (const [id, value] of [
      ['state', 'Hover'],
      ['size', 'Large'],
    ] as const) {
      const axis = variantAxisId(id);
      graph.addNode(
        node('frame', `${id}-set`, {
          componentSet: {
            defaultVariantId: `${id}-variant`,
            variantAxes: [
              { id: axis, name: id, values: [value], defaultValue: value },
            ],
          },
        }),
      );
      graph.addNode(
        node('frame', `${id}-variant`, {
          componentVariant: { coordinates: { [axis]: value } },
        }),
        `${id}-set`,
      );
    }

    const { nodes } = encodeNativeSceneSnapshot(graph, [
      'state-set',
      'size-set',
    ]);

    expect(
      nodes.flatMap(
        ({ components }) => components.componentVariant?.coordinates ?? [],
      ),
    ).toEqual([{ state: 'Hover' }, { size: 'Large' }]);
  });

  it('round-trips each selected-root role and includes only its exact component owners', () => {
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
      node('rect', 'bound-child', {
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
      'bound-child',
      'instance',
    ]) {
      const snapshot = encodeNativeSceneSnapshot(graph, [selectedId]);
      if (selectedId === 'variant') {
        expect(snapshot.nodes.map(({ id }) => id)).toEqual([
          'set',
          'variant',
          'bound-child',
        ]);
      }
      if (selectedId === 'bound-child') {
        expect(snapshot.nodes.map(({ id }) => id)).toEqual([
          'bound-child',
          'set',
          'variant',
        ]);
      }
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

  it('keeps selected roots detached in each original root and sibling order', () => {
    for (const ordinaryBeforeSet of [true, false]) {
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

      for (const rootIds of [
        ['variant', 'ordinary', 'outer-instance'],
        ['ordinary', 'variant', 'outer-instance'],
      ]) {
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
        expect(
          snapshot.nodes.find(({ id }) => id === 'ordinary')?.parentId,
        ).toBe(null);
        expect(
          snapshot.nodes.find(({ id }) => id === 'variant')?.parentId,
        ).toBe('set');

        const decoded = decodeNativeSceneSnapshot(snapshot);
        expect(decoded.getParent('ordinary')).toBeNull();
        expect(decoded.getChildIds('outer-variant')).toEqual(['set']);
        expect(decoded.getChildIds('set')).toEqual([
          'other-variant',
          'variant',
        ]);
        expect(encodeNativeSceneSnapshot(decoded, rootIds)).toEqual(snapshot);
      }
    }
  });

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
              marks: [{ type: 'fills', attrs: { value: RED_FILLS } }],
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

  it('rejects independently malformed copies of canonical ProseMirror JSON', () => {
    const mutations = [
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
    ] as const;
    const graph = createStandaloneSceneGraph();
    const text = node('text', 'text');
    text.components.text!.doc = buildTextListDocFragment(
      [
        {
          runs: [
            {
              text: 'Canonical',
              marks: [
                { type: 'fills', attrs: { value: RED_FILLS } },
                { type: 'fontWeight', attrs: { value: 700 } },
              ],
            },
          ],
        },
      ],
      [{ type: 'plain', level: 0 }],
    );
    graph.addNode(text);
    const encoded = JSON.stringify(encodeNativeSceneSnapshot(graph, ['text']));
    for (const [label, mutate] of mutations) {
      const snapshot = JSON.parse(encoded);
      const doc = snapshot.nodes[0].components.text.doc;
      expect(doc.content[0].content[0].marks).toHaveLength(2);
      mutate(doc);

      expect(() => decodeNativeSceneSnapshot(snapshot), label).toThrow(
        /canonical/i,
      );
    }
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
    // compatibility path: a snapshot carries the union or it is rejected.
    const legacyTuple = encode();
    legacyTuple.nodes[0].components.cornerRadius = {
      cornerRadius: [1, 2, 3, 4],
    };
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
        values: {
          topLeft: 1,
          topRight: 2,
          bottomRight: 3,
          bottomLeft: 4,
          top: 5,
        },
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

  it('rejects removed align-self and each invalid bound through the native layout child codec', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('rect', 'root', {
        layoutChild: {
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          participation: 'flow',
          bounds: { horizontal: {}, vertical: {} },
        },
      }),
    );
    const original = JSON.stringify(encodeNativeSceneSnapshot(graph, ['root']));
    expect(() => decodeNativeSceneSnapshot(JSON.parse(original))).not.toThrow();

    const removed = JSON.parse(original);
    removed.nodes[0].components.layoutChild.alignSelf = 'center';
    expect(() => decodeNativeSceneSnapshot(removed)).toThrow(/alignSelf/i);
    for (const [horizontal, message] of [
      [{ min: -1 }, /min.*non-negative/i],
      [{ max: -1 }, /max.*non-negative/i],
      [{ min: 80, max: 20 }, /min.*must not exceed.*max/i],
    ] as const) {
      const copy = JSON.parse(original);
      copy.nodes[0].components.layoutChild.bounds.horizontal = horizontal;
      expect(() => decodeNativeSceneSnapshot(copy)).toThrow(message);
    }
  });

  it('rejects vertical wrap, invalid Baseline axes and each missing Flex field on independent snapshots', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('frame', 'horizontal', {
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'horizontal',
            wrap: true,
            alignment: { horizontal: 'center', vertical: 'center' },
          },
        },
      }),
    );
    graph.addNode(
      node('frame', 'vertical', {
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'vertical',
            alignment: { horizontal: 'center', vertical: 'center' },
          },
        },
      }),
    );
    graph.addNode(
      node('frame', 'default', {
        children: { flexLayout: DEFAULT_FLEX_LAYOUT },
      }),
    );
    const originals = {
      horizontal: JSON.stringify(
        encodeNativeSceneSnapshot(graph, ['horizontal']),
      ),
      vertical: JSON.stringify(encodeNativeSceneSnapshot(graph, ['vertical'])),
      default: JSON.stringify(encodeNativeSceneSnapshot(graph, ['default'])),
    };

    const wrapped = JSON.parse(originals.horizontal);
    wrapped.nodes[0].components.children.flexLayout.direction = 'vertical';
    expect(() => decodeNativeSceneSnapshot(wrapped)).toThrow(
      /wrap.*horizontal|vertical.*wrap/i,
    );
    for (const [axis, direction] of [
      ['horizontal', 'horizontal'],
      ['horizontal', 'vertical'],
      ['vertical', 'vertical'],
    ] as const) {
      const copy = JSON.parse(originals[direction]);
      // The Baseline fixtures originally used the default non-wrapping layout.
      copy.nodes[0].components.children.flexLayout.wrap = false;
      copy.nodes[0].components.children.flexLayout.alignment[axis] = 'baseline';
      expect(() => decodeNativeSceneSnapshot(copy)).toThrow(
        /baseline.*horizontal layout.*vertical alignment/i,
      );
    }
    for (const field of ['wrap', 'counterAxis', 'stacking'] as const) {
      const copy = JSON.parse(originals.default);
      delete copy.nodes[0].components.children.flexLayout[field];
      expect(() => decodeNativeSceneSnapshot(copy)).toThrow(
        new RegExp(`${field}.*required`, 'i'),
      );
    }
  });

  it('round-trips each runtime-projected Flex hierarchy through one native document', () => {
    const cases = [
      {
        name: 'main-axis Fill under Hug',
        layout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug' as const, vertical: 'fixed' as const },
        },
        childSizing: {
          horizontal: 'fill' as const,
          vertical: 'fixed' as const,
        },
      },
      {
        name: 'only cross-axis Fill children under Hug',
        layout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed' as const, vertical: 'hug' as const },
        },
        childSizing: {
          horizontal: 'fixed' as const,
          vertical: 'fill' as const,
        },
      },
      {
        name: 'automatic distribution on a non-empty Hug main axis',
        layout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug' as const, vertical: 'fixed' as const },
          distribution: { mode: 'between' as const, gap: 10 },
        },
        childSizing: {
          horizontal: 'fixed' as const,
          vertical: 'fixed' as const,
        },
      },
      {
        name: 'wrapped cross-axis Fill',
        layout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
          wrap: true,
        },
        childSizing: {
          horizontal: 'fixed' as const,
          vertical: 'fill' as const,
        },
      },
    ];
    const graph = createStandaloneSceneGraph();
    const roots = cases.map(({ layout, childSizing }, index) => {
      const root = `layout-${index}`;
      graph.addNode(node('frame', root, { children: { flexLayout: layout } }));
      graph.addNode(
        node('rect', `${root}-child`, {
          layoutChild: {
            sizing: childSizing,
            participation: 'flow',
            bounds: { horizontal: {}, vertical: {} },
          },
        }),
        root,
      );
      return root;
    });
    const snapshot = encodeNativeSceneSnapshot(graph, roots);
    const restored = decodeNativeSceneSnapshot(
      JSON.parse(JSON.stringify(snapshot)),
    );
    try {
      expect(encodeNativeSceneSnapshot(restored, roots)).toEqual(snapshot);
      for (const [index, { name, layout, childSizing }] of cases.entries()) {
        const root = roots[index]!;
        expect(
          restored.getNode(root)?.components.children?.flexLayout,
          name,
        ).toEqual(layout);
        expect(
          restored.getNode(`${root}-child`)?.components.layoutChild?.sizing,
          name,
        ).toEqual(childSizing);
      }
    } finally {
      restored.destroy();
      graph.destroy();
    }
  });

  it('preserves dormant wrapped cross-axis Fill on hidden and absolute children', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('frame', 'root', {
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            wrap: true,
          },
        },
      }),
    );
    for (const [id, participation, visible] of [
      ['hidden', 'flow', false],
      ['absolute', 'absolute', true],
    ] as const) {
      graph.addNode(
        node('rect', id, {
          appearance: { visible },
          layoutChild: {
            sizing: { horizontal: 'fixed', vertical: 'fill' },
            participation,
            bounds: { horizontal: {}, vertical: {} },
          },
        }),
        'root',
      );
    }

    const snapshot = encodeNativeSceneSnapshot(graph, ['root']);
    const restored = decodeNativeSceneSnapshot(snapshot);
    try {
      expect(encodeNativeSceneSnapshot(restored, ['root'])).toEqual(snapshot);
    } finally {
      restored.destroy();
      graph.destroy();
    }
  });

  it('rejects unknown virtual property leaves and removed binding target metadata', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('frame', 'set', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
    );
    graph.addNode(
      node('frame', 'variant', {
        componentVariant: { coordinates: {} },
        children: { flexLayout: DEFAULT_FLEX_LAYOUT },
      }),
      'set',
    );
    graph.addNode(
      node('frame', 'root', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        instanceOverrides: {
          properties: [
            {
              layerPath: [],
              property: {
                kind: 'component-field',
                component: 'children',
                path: ['flexLayout', 'distribution', 'gap'],
              },
              value: {
                kind: 'value',
                value: 8,
                valueSource: { source: '{layout.gap}' },
              },
            },
          ],
        },
      }),
    );
    const malformedPath = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    malformedPath.nodes[0].components.instanceOverrides.properties[0].property.path =
      ['flexLayout', 'distribution', 'surprise'];
    expect(() => decodeNativeSceneSnapshot(malformedPath)).toThrow(
      /canonical property target/i,
    );

    const removedMetadata = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    removedMetadata.nodes[0].components.instanceOverrides.properties[0].value.valueSource.targetKey =
      'layout:gap';
    expect(() => decodeNativeSceneSnapshot(removedMetadata)).toThrow(
      /targetKey|unknown field/i,
    );

    const nonBindableSource = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    const sourcedValue =
      nonBindableSource.nodes[0].components.instanceOverrides.properties[0];
    sourcedValue.property.path = ['flexLayout', 'direction'];
    sourcedValue.value.value = 'vertical';
    expect(() => decodeNativeSceneSnapshot(nonBindableSource)).toThrow(
      /non-bindable/i,
    );
  });

  it('rejects every non-canonical value-source target key independently', () => {
    const keys = [
      'bogus-target-key',
      'transform:width:extra',
      'appearance-visibility:extra',
      'fill::paint',
    ] as const;
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('rect', 'root', {
        valueSources: {
          sources: { 'transform:width': { source: '{size.width}' } },
        },
      }),
    );
    const original = JSON.stringify(encodeNativeSceneSnapshot(graph, ['root']));
    for (const targetKey of keys) {
      const snapshot = JSON.parse(original);
      snapshot.nodes[0].components.valueSources.sources = {
        [targetKey]: { source: '{size.width}' },
      };
      expect(() => decodeNativeSceneSnapshot(snapshot), targetKey).toThrow(
        /canonical binding target/i,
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

it.each(['balance', 'pretty'])(
  'round-trips %s paragraph wrapping through a native snapshot',
  (strategy) => {
    const graph = createStandaloneSceneGraph();
    const text = node('text', 'wrapped');
    text.components.text!.doc = buildTextDocFragment([
      {
        attrs: { textWrapStrategy: strategy },
        runs: [{ text: 'Less repetition. More imagination.', marks: [] }],
      },
    ]);
    graph.addNode(text);
    const snapshot = encodeNativeSceneSnapshot(graph, ['wrapped']);
    const decoded = decodeNativeSceneSnapshot(snapshot);
    expect(
      textFragmentToPmJson(decoded.getNode('wrapped')!.components.text!.doc),
    ).toMatchObject({ content: [{ attrs: { textWrapStrategy: strategy } }] });
    const malformed = structuredClone(snapshot);
    malformed.nodes[0]!.components.text!.doc.content[0].attrs.textWrapStrategy =
      'unknown';
    expect(() => parseNativeSceneSnapshot(malformed)).toThrow(
      'textWrapStrategy',
    );
  },
);

describe('NativeSceneSnapshotV4: behavior', () => {
  const hover = {
    id: 'h',
    kind: 'hover',
    title: 'Lift',
    enabled: true,
    css: '&:hover{translate:0 -2px}',
  } as const;
  const tap = {
    id: 't',
    kind: 'press',
    title: 'Tap',
    enabled: true,
    js: '(el)=>{}',
  } as const;

  it('round-trips behavior entries and rejects an invalid one at the boundary', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('rect', 'root', {
        behavior: { entries: [hover, { ...tap, html: '<i>x</i>' }] },
      }),
    );
    const encoded = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    expect(
      decodeNativeSceneSnapshot(encoded).getNode('root')?.components.behavior
        ?.entries,
    ).toEqual([hover, { ...tap, html: '<i>x</i>' }]);
    encoded.nodes[0].components.behavior.entries[0].kind = 'explode';
    expect(() => decodeNativeSceneSnapshot(encoded)).toThrow(
      /behavior\.entries\[0\]/,
    );
    encoded.nodes[0].components.behavior = { entries: [], extra: 1 };
    expect(() => decodeNativeSceneSnapshot(encoded)).toThrow(/extra/);
  });
});

it('ignores gradient stop handles in text fill marks and text fill instance override values when hashing', () => {
  const gradientFill = {
    referenceId: 'gradient',
    paint: {
      type: 'linear-gradient' as const,
      angle: 0,
      stops: [
        { id: 'first', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { id: 'last', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    },
    opacity: 1,
    visible: true,
  };
  const graph = createStandaloneSceneGraph();
  const text = node('text', 'gradient-text');
  text.components.text!.doc = buildTextListDocFragment(
    [
      {
        runs: [
          {
            text: 'Gradient',
            marks: [{ type: 'fills', attrs: { value: [gradientFill] } }],
          },
        ],
      },
    ],
    [{ type: 'plain', level: 0 }],
  );
  graph.addNode(
    node('frame', 'gradient-set', {
      componentSet: { defaultVariantId: 'gradient-variant', variantAxes: [] },
    }),
  );
  graph.addNode(
    node('frame', 'gradient-variant', {
      componentVariant: { coordinates: {} },
    }),
    'gradient-set',
  );
  text.components.componentLayer = { id: componentLayerId('gradient-label') };
  graph.addNode(text, 'gradient-variant');
  const instance = node('frame', 'gradient-instance', {
    instance: { componentSetId: 'gradient-set', variantId: 'gradient-variant' },
    instanceOverrides: {
      properties: [
        {
          layerPath: [componentLayerId('gradient-label')],
          property: { kind: 'text-field', field: 'fills' },
          value: { kind: 'value', value: [gradientFill] },
        },
      ],
    },
  });
  graph.addNode(instance);
  const snapshot = encodeNativeSceneSnapshot(graph, [instance.id]);
  const changed = JSON.parse(
    JSON.stringify(snapshot)
      .replaceAll('"first"', '"new-first"')
      .replaceAll('"last"', '"new-last"'),
  );
  expect(canonicalizeNativeSceneSnapshot(changed)).not.toEqual(
    canonicalizeNativeSceneSnapshot(snapshot),
  );
  expect(hashNativeSceneSnapshot(changed)).toEqual(
    hashNativeSceneSnapshot(snapshot),
  );
});
