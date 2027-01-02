/**
 * An edit that repaints layers, previewed or committed, sends their fills alone.
 *
 * Invariant: for a page of frames, shapes, an image, texts with and without
 * words of their own colour, a component and its instances, and any mix of
 * previewed fills, other previews (place, size, parent, order, visibility),
 * their release and committed edits, any number of them in one frame, the
 * mirror the deltas build holds exactly what a fresh bulk of the same effective
 * scene does. A FILLS record says nothing about the rest of its layer, so one
 * sent where the mirror lacks more than the fills shows up here.
 */
import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { solidFill, type Fill } from '@repo/paint';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  buildTextDocFragment,
  createInstanceNode,
  type BaseNode,
  type NodeComponents,
} from '@repo/engine/nodes';

import {
  componentLayerId,
  LocalScene,
  type OwnedLocalScene,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import { touchesOnlyFills } from '../../../../src/core/nodeTouches';
import { DeltaSerializerV2 } from '../../../../src/render-core/delta/DeltaSerializerV2';
import { materializeSceneGeometry } from '../../../../src/systems/SceneGeometryProjection';
import { drainNodeChanges } from '../../../_nodeChanges';
import { applyDeltaV2ToPool, DecodedPoolV2 } from '../_deltaDecodeV2';
import { canonicalDump } from '../_poolDump';

// An override on a copy addresses a fill of its component by this id.
const red: Fill = {
  ...solidFill({ r: 1, g: 0, b: 0, a: 1 }),
  referenceId: 'first',
};
const image: Fill = {
  ...red,
  paint: { type: 'image', imageHash: 'image-key', scaleMode: 'fill' },
};
const paints: readonly Fill[][] = [
  [red],
  [solidFill({ r: 0, g: 0, b: 1, a: 1 }, { opacity: 0.5 }), red],
  [{ ...red, ...solidFill({ r: 0, g: 1, b: 0, a: 1 }) }],
  [],
  [image],
];

const LAYERS = [
  'list',
  'shape',
  'plain',
  'marked',
  'inner',
  'leaf',
  'photo',
  'set',
  'variant',
  'part',
  'label',
  'caption',
  'instance',
] as const;
type InstanceOverrides = NonNullable<NodeComponents['instanceOverrides']>;

const COMPONENT: readonly string[] = [
  'set',
  'variant',
  'part',
  'label',
  'caption',
];
/** Copies with a text or a fill of their own or of the copy inside them. */
const REPEATING = ['instance', 'nested', 'inside', 'outer', 'outer-copy'];
const INSTANCES = [...REPEATING, 'copy'];
const PARENTS = ['list', 'inner', 'variant'] as const;

type Edit =
  | { kind: 'paint'; on: number; paint: number; second: boolean }
  | { kind: 'place'; on: number; x: number }
  | { kind: 'size'; on: number; width: number }
  | { kind: 'reparent'; on: number; under: number }
  | { kind: 'reorder'; on: number; index: string }
  | { kind: 'hide'; on: number }
  | { kind: 'release'; on: number }
  | { kind: 'clear' }
  | { kind: 'commit-paint'; on: number; paint: number }
  | { kind: 'commit-size'; on: number; width: number }
  | { kind: 'type'; on: number; text: string };

const on = fc.nat({ max: LAYERS.length - 1 });
const paint = fc.nat({ max: paints.length - 1 });
// Few sizes, so that edits come back to one the mirror was sent before.
const width = fc.constantFrom(10, 100, 150);
const edit: fc.Arbitrary<Edit> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('paint' as const),
      on,
      paint,
      second: fc.nat({ max: 5 }).map((n) => n === 0),
    }),
  },
  fc.record({ kind: fc.constant('place' as const), on, x: width }),
  fc.record({ kind: fc.constant('size' as const), on, width }),
  fc.record({
    kind: fc.constant('reparent' as const),
    on,
    under: fc.nat({ max: PARENTS.length - 1 }),
  }),
  fc.record({
    kind: fc.constant('reorder' as const),
    on,
    index: fc.constantFrom('a0', 'a1V', 'zz'),
  }),
  fc.record({ kind: fc.constant('hide' as const), on }),
  fc.record({ kind: fc.constant('release' as const), on }),
  fc.constant({ kind: 'clear' as const }),
  fc.record({ kind: fc.constant('commit-paint' as const), on, paint }),
  fc.record({ kind: fc.constant('commit-size' as const), on, width }),
  fc.record({
    kind: fc.constant('type' as const),
    on: fc.constantFrom(LAYERS.indexOf('plain'), LAYERS.indexOf('label')),
    text: fc.constantFrom('', 'Other', 'Longer words'),
  }),
);

function buildScene() {
  const graph = createStandaloneSceneGraph();
  const layout = { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT };
  const text = (words: readonly string[], coloured = false) => ({
    ...createTestNode('text').components.text!,
    doc: buildTextDocFragment(
      words.map((word, index) => ({
        runs: [
          {
            text: word,
            marks:
              coloured && index === 0
                ? [{ type: 'fills', attrs: { value: [red] } }]
                : [],
          },
        ],
      })),
    ),
  });
  const add = (id: string, parentId: string | null, node: BaseNode) =>
    graph.addNode({ ...node, id }, parentId);
  add('list', null, createTestNode('frame', { children: layout }));
  add('shape', 'list', createTestNode('rect'));
  add(
    'plain',
    'list',
    createTestNode('text', { text: text(['Two', 'lines']) }),
  );
  add(
    'marked',
    'list',
    createTestNode('text', { text: text(['Own', 'colour'], true) }),
  );
  add('inner', 'list', createTestNode('frame', { children: layout }));
  add('leaf', 'inner', createTestNode('path'));
  add('photo', null, createTestNode('rect', { fills: { fills: [image] } }));
  add(
    'set',
    null,
    createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          { id: 'words', name: 'Words', type: 'text', defaultValue: 'Caption' },
        ],
      },
    }),
  );
  add(
    'variant',
    'set',
    createTestNode('frame', {
      componentVariant: { coordinates: {} },
      componentLayer: { id: componentLayerId('variant') },
    }),
  );
  add(
    'part',
    'variant',
    createTestNode('rect', {
      fills: { fills: [red] },
      componentLayer: { id: componentLayerId('part') },
    }),
  );
  add(
    'label',
    'variant',
    createTestNode('text', {
      text: text(['Label']),
      componentLayer: { id: componentLayerId('label') },
    }),
  );
  add(
    'caption',
    'variant',
    createTestNode('text', {
      text: text(['Caption']),
      componentLayer: { id: componentLayerId('caption') },
      componentPropertyRefs: { characters: 'words' },
    }),
  );
  const copy = (
    of: string,
    properties: InstanceOverrides['properties'] = [],
  ) => {
    const instance = createInstanceNode({
      componentSetId: of === 'variant' ? 'set' : 'outer-set',
      variantId: of,
      transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
    });
    instance.components.instanceOverrides = { properties };
    return instance;
  };
  const half = (layerPath: string[]): InstanceOverrides['properties'] => [
    {
      layerPath: layerPath.map(componentLayerId),
      property: {
        kind: 'collection-item-field',
        component: 'fills',
        itemId: 'first',
        field: 'opacity',
      },
      value: { kind: 'value', value: 0.5 },
    },
  ];
  add(
    'instance',
    null,
    copy('variant', [
      {
        layerPath: [componentLayerId('label')],
        property: { kind: 'text-field', field: 'content' },
        value: { kind: 'value', value: 'Own words' },
      },
    ]),
  );
  add('nested', 'inner', copy('variant', half(['part'])));
  add('copy', null, copy('variant'));
  add(
    'outer-set',
    null,
    createTestNode('frame', {
      componentSet: { defaultVariantId: 'outer-variant', variantAxes: [] },
    }),
  );
  add(
    'outer-variant',
    'outer-set',
    createTestNode('frame', {
      componentVariant: { coordinates: {} },
      componentLayer: { id: componentLayerId('outer-variant') },
    }),
  );
  const inside = copy('variant', [
    {
      layerPath: [componentLayerId('caption')],
      property: { kind: 'text-field', field: 'fontSize' },
      value: { kind: 'value', value: 20 },
    },
  ]);
  inside.components.componentLayer = { id: componentLayerId('inside') };
  add('inside', 'outer-variant', inside);
  add('outer', null, copy('outer-variant', half(['inside', 'part'])));
  add(
    'outer-copy',
    null,
    copy('outer-variant', [
      {
        layerPath: [componentLayerId('inside')],
        property: {
          kind: 'component-field',
          component: 'componentProperties',
          path: ['values', 'words'],
        },
        value: { kind: 'value', value: 'Other caption' },
      },
    ]),
  );
  materializeSceneGeometry(graph, [...graph.getAllNodes().keys()]);
  return graph;
}

class Scene {
  readonly graph = buildScene();
  readonly local = new LocalScene(this.graph);
  readonly serializer = this.createSerializer();
  private readonly pool = new DecodedPoolV2();
  private owner = this.local.forOwner(Symbol('preview'));
  private second = this.local.forOwner(Symbol('second preview'));
  /** What previews touched since the last frame; `null` is a whole layer. */
  private readonly previewed = new Map<
    string,
    ReadonlySet<keyof NodeComponents> | null
  >();
  private readonly unsubscribe = this.local.subscribe((change) => {
    for (const id of change.affectedIds) {
      const known = this.previewed.get(id);
      const touched = change.touched?.get(id);
      this.previewed.set(
        id,
        known === null || touched === undefined
          ? null
          : new Set([...(known ?? []), ...touched]),
      );
    }
  });

  constructor() {
    applyDeltaV2ToPool(this.pool, this.serializer.serializeBulk());
    drainNodeChanges(this.graph);
  }

  private createSerializer(): DeltaSerializerV2 {
    return new DeltaSerializerV2(this.graph, this.local, {
      pageId: 'page',
      components: createTestComponentIndex(this.graph),
    });
  }

  apply(edit: Edit): void {
    const { graph, local, owner } = this;
    if (edit.kind === 'clear') {
      owner.clear();
      this.second.clear();
      this.owner = local.forOwner(Symbol('preview'));
      this.second = local.forOwner(Symbol('second preview'));
      return;
    }
    const id = LAYERS[edit.on]!;
    switch (edit.kind) {
      case 'paint':
        (edit.second ? this.second : owner).overrideNode(id, {
          fills: { fills: paints[edit.paint]! },
        });
        return;
      case 'place':
        owner.overrideNode(id, { transform: { x: edit.x } });
        return;
      case 'size':
        owner.overrideNode(id, { transform: { width: edit.width } });
        return;
      case 'reparent':
        this.reparent(owner, id, PARENTS[edit.under]!);
        return;
      case 'reorder':
        if (local.getEffectiveNode(id)) owner.reorder(id, edit.index);
        return;
      case 'hide':
        // A preview inside a hidden frame is outside this property.
        if (!graph.getChildIds(id).length)
          owner.setHidden(id, !local.isHidden(id));
        return;
      case 'release':
        owner.releaseOverride(id);
        this.second.releaseOverride(id);
        return;
      case 'commit-paint':
        if (id === 'instance') return;
        graph.replaceCollectionItems(id, 'fills', paints[edit.paint]!);
        return;
      case 'commit-size':
        graph.updateComponent(id, 'transform', { width: edit.width });
        return;
      case 'type':
        graph.editTextBody(id, (body) => body.setPlainText(edit.text));
    }
  }

  private reparent(owner: OwnedLocalScene, id: string, under: string): void {
    // Components stay where they are defined, and no parent sits in its child.
    if (COMPONENT.includes(id)) return;
    if (id === 'instance' && under === 'variant') return;
    for (
      let at: string | null | undefined = under;
      at;
      at = this.local.getEffectiveParentId(at)
    )
      if (at === id) return;
    owner.reparent(id, under);
  }

  /** One frame, told what changed as the frame loop tells it. */
  push(): void {
    const changes = drainNodeChanges(this.graph);
    const { nodes: committed, nodeTouches } = changes;
    // The component registry names the instances of a component that changed:
    // of one only repainted, those whose records repeat its fills.
    const sources = COMPONENT.filter((id) => committed.has(id));
    const repainted = sources.every((id) =>
      touchesOnlyFills(nodeTouches.get(id)),
    );
    const consumers =
      sources.length === 0 ? [] : repainted ? REPEATING : INSTANCES;
    for (const id of consumers) {
      committed.add(id);
      nodeTouches.delete(id);
    }
    const previewOnly = new Set<string>();
    for (const [id, touched] of this.previewed) {
      const known = committed.has(id) ? nodeTouches.get(id) : new Set<never>();
      if (!committed.has(id)) previewOnly.add(id);
      if (known === undefined || touched === null) nodeTouches.delete(id);
      else nodeTouches.set(id, new Set([...known, ...touched]));
    }
    this.previewed.clear();
    const nodes = new Set([...committed, ...previewOnly]);
    applyDeltaV2ToPool(
      this.pool,
      this.serializer.serializeIncremental(
        nodes,
        { ...changes, nodes },
        true,
        previewOnly,
      ),
    );
  }

  expectBulkEquivalent(): void {
    const fresh = this.createSerializer();
    const expected = new DecodedPoolV2();
    const nodes = { getAllNodes: () => this.local.getEffectiveNodeMap() };
    try {
      applyDeltaV2ToPool(expected, fresh.serializeBulk());
      expect(canonicalDump(this.pool, this.serializer, nodes)).toEqual(
        canonicalDump(expected, fresh, nodes),
      );
    } finally {
      fresh.dispose();
    }
  }

  dispose(): void {
    this.unsubscribe();
    this.serializer.dispose();
    this.graph.destroy();
  }
}

describe('a repaint', () => {
  // Its record repeats that text whole, though it sets nothing but the words.
  it('reaches a copy that gives other words to a text styled inside it', () => {
    const scene = new Scene();
    try {
      for (const paint of [1, 2, 3]) {
        scene.apply({
          kind: 'paint',
          on: LAYERS.indexOf('caption'),
          paint,
          second: false,
        });
        scene.push();
        scene.expectBulkEquivalent();
      }
    } finally {
      scene.dispose();
    }
  });

  it.prop(
    [
      fc.array(fc.array(edit, { minLength: 1, maxLength: 4 }), {
        minLength: 1,
        maxLength: 8,
      }),
    ],
    { numRuns: 80 },
  )('matches a fresh bulk of the same scene', (frames) => {
    const scene = new Scene();
    try {
      for (const edits of frames) {
        for (const step of edits) scene.apply(step);
        scene.push();
        scene.expectBulkEquivalent();
      }
    } finally {
      scene.dispose();
    }
  });

  // Another person's preview hides the frame while a Token is dragged here.
  it('leaves with a frame hidden in the same frame, and returns with it', () => {
    const scene = new Scene();
    try {
      const other = scene.local.forOwner(Symbol('other'));
      const paintLeaf = (paint: number) =>
        scene.apply({
          kind: 'paint',
          on: LAYERS.indexOf('leaf'),
          paint,
          second: false,
        });
      paintLeaf(0);
      scene.push();
      paintLeaf(2);
      other.setHidden('inner', true);
      scene.push();
      paintLeaf(1);
      scene.push();
      other.setHidden('inner', false);
      scene.push();
      scene.expectBulkEquivalent();
    } finally {
      scene.dispose();
    }
  });
});
