import { fc } from '@fast-check/vitest';
import { createInstanceNode } from '@repo/engine/nodes';
import { COLLECTION_KEYS, type CollectionKey } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';

/**
 * Implements `WithToStringMethod` so a counterexample prints the divergence
 * that produced it. Without it fast-check stringifies the whole `SceneGraph`
 * — Y.Doc, observers and all — which on a real failure was megabytes of text
 * that says nothing about which `kind` disagreed.
 */
export interface DivergedInstance extends fc.WithToStringMethod {
  graph: ReturnType<typeof createStandaloneSceneGraph>;
  instanceId: string;
}

/** Which ways this instance was made to differ from its component. */
interface Divergence {
  name: boolean;
  /** One flag per array-backed collection the enumeration walks. */
  collections: Readonly<Record<CollectionKey, boolean>>;
  size: boolean;
  properties: readonly string[];
}

/**
 * Built FROM `COLLECTION_KEYS`, not from a hand-written list beside it.
 *
 * Spelling the collections out here once generated two of the three, leaving a
 * `COLLECTION_KEYS` entry that the branch's central invariant — what the menu
 * offers is what the code can undo — never once saw. Deriving the record makes
 * a fourth collection impossible to miss: it arrives generated.
 */
const collectionFlags = fc.record(
  Object.fromEntries(COLLECTION_KEYS.map((key) => [key, fc.boolean()])) as {
    [K in CollectionKey]: fc.Arbitrary<boolean>;
  },
);

const divergence: fc.Arbitrary<Divergence> = fc.record({
  name: fc.boolean(),
  collections: collectionFlags,
  size: fc.boolean(),
  properties: fc.uniqueArray(fc.constantFrom('p-label', 'p-icon', 'p-state'), {
    maxLength: 3,
  }),
});

/**
 * An instance diverged from its component in an arbitrary combination of the
 * ways the document can express.
 */
export const divergedInstance: fc.Arbitrary<DivergedInstance> = divergence.map(
  (spec) => {
    const graph = createStandaloneSceneGraph();
    // Named as the product names one: the SET carries the component's name, its
    // first variant is 'Default', and an instance is created under the SET's name.
    const set = {
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'v', variantAxes: [] },
      }),
      name: 'Card',
    };
    graph.addNode(set);
    graph.updateComponent(set.id, 'componentPropertyDefs', {
      definitions: [
        { id: 'p-label', name: 'Label', type: 'text', defaultValue: '' },
        { id: 'p-icon', name: 'Icon', type: 'text', defaultValue: '' },
        { id: 'p-state', name: 'State', type: 'boolean', defaultValue: false },
      ],
    });

    const variant = {
      ...createTestNode('frame', {
        transform: { x: 0, y: 0, width: 240, height: 140, rotation: 0 },
      }),
      name: 'Default',
    };
    graph.addNode(variant, set.id);

    const instance = {
      ...createInstanceNode({
        transform: { x: 400, y: 0, width: 240, height: 140, rotation: 0 },
        componentSetId: set.id,
        variantId: variant.id,
      }),
      name: 'Card',
    };
    graph.addNode(instance);

    if (spec.name) graph.updateNode(instance.id, { name: 'Hero card' });
    for (const key of COLLECTION_KEYS) {
      if (spec.collections[key])
        graph.replaceCollectionItems(instance.id, key, []);
    }
    if (spec.size)
      graph.updateComponent(instance.id, 'transform', { width: 500 });
    if (spec.properties.length > 0) {
      graph.updateComponent(instance.id, 'componentProperties', {
        values: Object.fromEntries(spec.properties.map((id) => [id, 'x'])),
      });
    }
    // Placement always differs; it must never be reported or reset.
    graph.updateComponent(instance.id, 'transform', { y: 77 });

    return {
      graph,
      instanceId: instance.id,
      [fc.toStringMethod]: () => `divergedInstance(${JSON.stringify(spec)})`,
    };
  },
);
