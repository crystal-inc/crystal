import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createNode } from '../../../src/nodes';
import { createStandaloneSceneGraph } from '../../../src/testing';
import {
  collectNativeSceneSelectedNodeIds,
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '../../../src/serialization';

const forestArb = fc
  .uniqueArray(fc.stringMatching(/^[a-z][a-z0-9]{0,5}$/), {
    minLength: 1,
    maxLength: 20,
  })
  .chain((ids) =>
    fc.array(fc.nat(), { minLength: ids.length, maxLength: ids.length }).map(
      (parentHints) => ({
        ids,
        parents: ids.map((_id, index) => {
          if (index === 0) return null;
          const slot = parentHints[index]! % (index + 1);
          return slot === index ? null : ids[slot]!;
        }),
      }),
    ),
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

function exactCodecNodeIdSet(
  snapshot: ReturnType<typeof encodeNativeSceneSnapshot>,
  selection: readonly string[],
): Set<string> {
  return new Set(
    encodeNativeSceneSnapshot(
      decodeNativeSceneSnapshot(snapshot),
      selection,
    ).nodes.map(({ id }) => id),
  );
}

it.prop([forestArb], { numRuns: 100 })(
  'matches the authoritative codec-selected set for generated valid forests',
  ({ ids, parents }) => {
    const graph = createStandaloneSceneGraph();
    ids.forEach((id, index) => addNode(graph, id, undefined, parents[index]));
    const snapshot = encodeNativeSceneSnapshot(graph, graph.getRootIds());
    const selection = snapshot.rootIds.filter((_id, index) => index % 2 === 0);

    expect(
      new Set(collectNativeSceneSelectedNodeIds(snapshot, selection)),
    ).toEqual(exactCodecNodeIdSet(snapshot, selection));
  },
);

it.prop(
  [
    fc.record({
      useActiveVariant: fc.boolean(),
      useDefaultSwap: fc.boolean(),
      usePreferredSwap: fc.boolean(),
      useOverrideSwap: fc.boolean(),
    }),
  ],
  { numRuns: 100 },
)(
  'matches the authoritative codec-selected set for locked component-reference surfaces',
  ({ useActiveVariant, useDefaultSwap, usePreferredSwap, useOverrideSwap }) => {
    const graph = createStandaloneSceneGraph();
    addNode(graph, 'screen');
    addNode(
      graph,
      'instance',
      {
        instance: {
          componentSetId: 'set',
          variantId: useActiveVariant ? 'variant-b' : 'variant-a',
        },
        componentProperties: {
          values: {
            swap: useOverrideSwap ? 'override-set' : 'default-set',
          },
        },
      },
      'screen',
    );
    addNode(graph, 'set', {
      componentSet: { defaultVariantId: 'variant-a', variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'visible',
            name: 'Visible',
            type: 'boolean',
            defaultValue: true,
          },
          {
            id: 'swap',
            name: 'Swap',
            type: 'instanceSwap',
            defaultValue: useDefaultSwap ? 'default-set' : 'override-set',
            preferredValues: usePreferredSwap ? ['preferred-set'] : [],
          },
        ],
      },
    });
    addNode(
      graph,
      'variant-a',
      { componentVariant: { coordinates: {} } },
      'set',
    );
    addNode(
      graph,
      'variant-b',
      { componentVariant: { coordinates: {} } },
      'set',
    );
    addNode(
      graph,
      'definition-owner-child',
      { componentPropertyRefs: { visible: 'visible' } },
      'variant-a',
    );
    for (const prefix of ['default', 'preferred', 'override'] as const) {
      addNode(graph, `${prefix}-set`, {
        componentSet: {
          defaultVariantId: `${prefix}-variant`,
          variantAxes: [],
        },
      });
      addNode(
        graph,
        `${prefix}-variant`,
        { componentVariant: { coordinates: {} } },
        `${prefix}-set`,
      );
    }
    addNode(graph, 'unrelated');
    const snapshot = encodeNativeSceneSnapshot(graph, ['screen', 'unrelated']);

    expect(
      new Set(collectNativeSceneSelectedNodeIds(snapshot, ['screen'])),
    ).toEqual(exactCodecNodeIdSet(snapshot, ['screen']));
  },
);
