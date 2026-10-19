import { expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { createInstanceNode } from '@repo/engine/nodes';
import {
  LocalScene,
  resolveInstanceTreeResult,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';

vi.mock('@repo/engine/scene', async (importOriginal) => {
  const original = await importOriginal<typeof import('@repo/engine/scene')>();
  return {
    ...original,
    resolveInstanceTreeResult: vi.fn(original.resolveInstanceTreeResult),
  };
});

it('resolves each active instance once for the layout and encoding of one wire batch', () => {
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
  source.batchUpdate(() => {
    source.addNode(set);
    source.addNode(variant, set.id);
    for (let i = 0; i < 100; i++) {
      const child = createTestNode('rect');
      child.id = `child${i}`;
      source.addNode(child, variant.id);
    }
  });
  consumer.batchUpdate(() => {
    for (let i = 0; i < 2; i++)
      consumer.addNode(
        createInstanceNode({
          transform: { x: i * 150, y: 0, width: 100, height: 100, rotation: 0 },
          componentSetId: set.id,
          variantId: variant.id,
        }),
      );
  });
  const components: ComponentIndexReader = {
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
    getInstances: () => [],
  };
  const serializer = new DeltaSerializerV2(consumer, new LocalScene(consumer), {
    pageId: 'consumer',
    components,
  });
  try {
    vi.mocked(resolveInstanceTreeResult).mockClear();
    serializer.serializeBulk();
    expect(resolveInstanceTreeResult).toHaveBeenCalledTimes(2);
  } finally {
    serializer.dispose();
    source.destroy();
    consumer.destroy();
  }
});
