import { expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { createInstanceNode } from '@repo/engine/nodes';
import {
  LocalScene,
  type ComponentIndexReader,
  type ComponentIndexChangeSource,
  type ComponentIndexChange,
} from '@repo/engine/scene';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';

it('installs and refreshes a wide foreign component with linear sibling membership work', () => {
  const n = 400;
  const source = createStandaloneSceneGraph();
  const consumer = createStandaloneSceneGraph();
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  set.id = 'set';
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  variant.id = 'variant';
  const children = Array.from({ length: n }, (_, i) => {
    const node = createTestNode('rect');
    node.id = `child-${i}`;
    return node;
  });
  source.batchUpdate(() => {
    source.addNode(set);
    source.addNode(variant, set.id);
    for (const child of children) source.addNode(child, variant.id);
  });
  const instance = createInstanceNode({
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    componentSetId: set.id,
    variantId: variant.id,
  });
  consumer.addNode(instance);
  let publish: ((change: ComponentIndexChange) => void) | undefined;
  const components: ComponentIndexReader & ComponentIndexChangeSource = {
    resolveComponentSet: ({ nodeId }) =>
      nodeId === set.id
        ? {
            address: { pageId: 'source', nodeId: set.id },
            node: set,
            scene: source,
          }
        : undefined,
    getComponentSet: ({ pageId, nodeId }) =>
      pageId === 'source' && nodeId === set.id ? set : undefined,
    getVariant: ({ pageId, componentSetId, variantId }) =>
      pageId === 'source' &&
      componentSetId === set.id &&
      variantId === variant.id
        ? variant
        : undefined,
    getVariantLayer: () => undefined,
    getInstances: () => [{ pageId: 'consumer', nodeId: instance.id }],
    subscribeComponentIndex: (listener) => {
      publish = listener;
      return () => {
        publish = undefined;
      };
    },
  };
  const serializer = new DeltaSerializerV2(consumer, new LocalScene(consumer), {
    pageId: 'consumer',
    components,
  });
  // Operation budget rather than elapsed time: linear scans over sibling lists
  // must not run once per child, even on a slow or shared CI runner.
  const childIds = new Set(children.map((node) => node.id));
  const originalIncludes = Array.prototype.includes;
  let scannedSiblings = 0;
  const includes = vi
    .spyOn(Array.prototype, 'includes')
    .mockImplementation(function (
      this: unknown[],
      value: unknown,
      from?: number,
    ) {
      if (typeof value === 'string' && childIds.has(value))
        scannedSiblings += this.length;
      return originalIncludes.call(this, value, from);
    });
  try {
    const bulk = serializer.serializeBulk();
    expect(new DataView(bulk).getUint32(6, true)).toBe(n + 3);
    expect(scannedSiblings).toBeLessThanOrEqual(n * 4);
    scannedSiblings = 0;
    source.updateComponent(children[0]!.id, 'transform', { x: 200 });
    publish?.({
      pageId: 'source',
      nodeIds: new Set([children[0]!.id]),
      componentSetIds: new Set([set.id]),
    });
    const refreshed = serializer.serializeIncremental(new Set());
    // The hidden definition root remains in receiver membership, so unchanged
    // authored paint order needs no root REORDER after dependency refresh.
    expect(new DataView(refreshed).getUint32(6, true)).toBe(n + 3);
    expect(scannedSiblings).toBeLessThanOrEqual(n * 4);
    for (const child of children)
      expect(serializer.internedId(child.id)).toBeDefined();
  } finally {
    includes.mockRestore();
    serializer.dispose();
    source.destroy();
    consumer.destroy();
  }
});
