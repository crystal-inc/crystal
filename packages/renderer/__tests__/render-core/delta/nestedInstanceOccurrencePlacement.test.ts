import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import {
  componentLayerId,
  InstanceTreeMemo,
  LocalScene,
  type ResolveInstanceTreeResult,
  type SceneGraph,
} from '@repo/engine/scene';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { DecodedPoolV2, applyDeltaV2ToPool } from './_deltaDecodeV2';

const row = (padding: { left: number; right: number }) => ({
  ...DEFAULT_FLEX_LAYOUT,
  direction: 'horizontal' as const,
  sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
  alignment: { horizontal: 'start' as const, vertical: 'center' as const },
  distribution: { mode: 'packed' as const, gap: 0 },
  padding: { top: 0, bottom: 0, ...padding },
});
const item = (
  horizontal: 'fill' | 'fixed',
  participation: 'flow' | 'absolute' = 'flow',
) => ({
  ...DEFAULT_FLEX_ITEM_LAYOUT,
  sizing: { horizontal, vertical: 'fixed' as const },
  participation,
});

/**
 * A compact size field: `[ label (Fill) | sizing (Fixed 10) ]`, padding 0 8,
 * whose 10-wide sizing frame holds an ABSOLUTE 14×14 `svg` frame at (0, 5)
 * with a NESTED caret instance in it. Several instances fill rows of
 * different widths, so each occurrence's sizing frame sits at width − 18.
 */
function fieldScene(widths: readonly number[]) {
  const graph = createStandaloneSceneGraph();
  const add = (
    id: string,
    parentId: string | null,
    type: 'frame' | 'rect',
    components: Parameters<typeof createTestNode>[1],
  ) => graph.addNode({ ...createTestNode(type, components), id }, parentId);

  add('caret-set', null, 'frame', {
    transform: { x: 0, y: 1000, width: 14, height: 14 },
    componentSet: { defaultVariantId: 'caret-variant', variantAxes: [] },
  });
  add('caret-variant', 'caret-set', 'frame', {
    transform: { width: 14, height: 14 },
    componentVariant: { coordinates: {} },
  });
  add('caret-glyph', 'caret-variant', 'rect', {
    transform: { x: 3, y: 5, width: 8, height: 4 },
    componentLayer: { id: componentLayerId('glyph') },
  });

  add('field-set', null, 'frame', {
    transform: { x: 0, y: 2000, width: 100, height: 24 },
    componentSet: { defaultVariantId: 'field-variant', variantAxes: [] },
  });
  add('field-variant', 'field-set', 'frame', {
    transform: { width: 100, height: 24 },
    componentVariant: { coordinates: {} },
    children: { clipContent: false, flexLayout: row({ left: 8, right: 8 }) },
  });
  add('label', 'field-variant', 'frame', {
    transform: { x: 8, y: 0, width: 74, height: 24 },
    componentLayer: { id: componentLayerId('label') },
    layoutChild: item('fill'),
  });
  add('sizing', 'field-variant', 'frame', {
    transform: { x: 82, y: 0, width: 10, height: 24 },
    componentLayer: { id: componentLayerId('sizing') },
    children: { clipContent: false, flexLayout: row({ left: 0, right: 0 }) },
    layoutChild: item('fixed'),
  });
  add('svg', 'sizing', 'frame', {
    transform: { x: 0, y: 5, width: 14, height: 14 },
    componentLayer: { id: componentLayerId('svg') },
    layoutChild: item('fixed', 'absolute'),
  });
  add('icon', 'svg', 'frame', {
    transform: { x: 0, y: 0, width: 14, height: 14 },
    componentLayer: { id: componentLayerId('icon') },
    instance: { componentSetId: 'caret-set', variantId: 'caret-variant' },
  });

  widths.forEach((width, index) => {
    add(`row-${index}`, null, 'frame', {
      transform: { x: 0, y: index * 40, width, height: 24 },
      children: { clipContent: false, flexLayout: row({ left: 0, right: 0 }) },
    });
    add(`field-${index}`, `row-${index}`, 'frame', {
      transform: { width: 100, height: 24 },
      instance: { componentSetId: 'field-set', variantId: 'field-variant' },
      layoutChild: item('fill'),
    });
  });
  return graph;
}

/** Each field occurrence's sizing-frame x as the decoded wire places it. */
function sizingX(
  pool: DecodedPoolV2,
  serializer: DeltaSerializerV2,
  count: number,
): number[] {
  const sizing = serializer.internedId('sizing');
  return Array.from({ length: count }, (_, index) => {
    const id = serializer.internedId(`field-${index}`)!;
    const records = pool.get(id)?.instanceOverrides?.records ?? [];
    const record = records.find(
      (candidate) =>
        candidate.sourceId === sizing && candidate.scope.length === 0,
    );
    return record?.x ?? pool.get(sizing!)!.x;
  });
}

function serializerFor(graph: SceneGraph) {
  return new DeltaSerializerV2(graph, new LocalScene(graph), {
    pageId: 'page',
    components: createTestComponentIndex(graph),
    memo: new InstanceTreeMemo<ResolveInstanceTreeResult>().pass(),
  });
}

describe('nested instance placement per outer occurrence', () => {
  it('places each occurrence’s sizing frame at its own width − 18', () => {
    const widths = [72, 77, 72, 77, 90];
    const graph = fieldScene(widths);
    const serializer = serializerFor(graph);
    try {
      const pool = new DecodedPoolV2();
      applyDeltaV2ToPool(pool, serializer.serializeBulk());
      expect(sizingX(pool, serializer, widths.length)).toEqual(
        widths.map((width) => Math.fround(width - 18)),
      );
    } finally {
      serializer.dispose();
    }
  });

  it('moves only the resized occurrence’s sizing frame', () => {
    const widths = [72, 77, 72, 77, 90];
    const graph = fieldScene(widths);
    const serializer = serializerFor(graph);
    try {
      const pool = new DecodedPoolV2();
      applyDeltaV2ToPool(pool, serializer.serializeBulk());
      graph.updateComponent('row-1', 'transform', {
        ...graph.getNode('row-1')!.components.transform,
        width: 81,
      });
      applyDeltaV2ToPool(pool, serializer.serializeIncremental());
      const next = [...widths];
      next[1] = 81;
      expect(sizingX(pool, serializer, widths.length)).toEqual(
        next.map((width) => Math.fround(width - 18)),
      );
    } finally {
      serializer.dispose();
    }
  });
});
