import { expect, it, vi } from 'vitest';
import {
  componentLayerId,
  nodeSceneTarget,
  sceneTargetKey,
  type SceneTargetKey,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { buildLayerTreeProjection } from '@/features/editor/ui/layers/layerTreeProjection';

vi.mock('@repo/engine/scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/engine/scene')>();
  return { ...actual, sceneTargetKey: vi.fn(actual.sceneTargetKey) };
});

it('opens and closes a 4096-level instance while preserving canonical row keys without re-encoding every path prefix', () => {
  const depth = 4096;
  const graph = createStandaloneSceneGraph();
  const layerIds = Array.from({ length: depth }, (_, i) =>
    componentLayerId('layer"\\' + i),
  );
  graph.batchUpdate(() => {
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    graph.addNode({ ...set, id: 'set' });
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    graph.addNode({ ...variant, id: 'variant' }, 'set');
    for (let i = 0; i < depth; i++) {
      const layer = createTestNode('frame', {
        componentLayer: { id: layerIds[i]! },
      });
      graph.addNode({ ...layer, id: String(i) }, i ? String(i - 1) : 'variant');
    }
    const instance = createTestNode('frame', {
      instance: { componentSetId: 'set', variantId: 'variant' },
    });
    graph.addNode({ ...instance, id: 'instance' });
  });
  const root = sceneTargetKey(nodeSceneTarget('instance'));
  const key = (length: number) =>
    sceneTargetKey({
      kind: 'instance-layer',
      instanceId: 'instance',
      layerPath: layerIds.slice(0, length),
    });
  const first = key(1);
  const middle = key(depth / 2);
  const leaf = key(depth);
  const build = (collapsedKeys: ReadonlySet<SceneTargetKey>) =>
    buildLayerTreeProjection({
      graph,
      pageId: 'page',
      components: createTestComponentIndex(graph),
      rootIds: ['instance'],
      collapsedKeys,
    });
  const readKey = vi.mocked(sceneTargetKey);
  const original = readKey.getMockImplementation()!;
  let segmentsEncoded = 0;
  readKey.mockImplementation((target) => {
    if (target.kind === 'instance-layer')
      segmentsEncoded += target.layerPath.length;
    if (segmentsEncoded > depth * 4)
      throw new Error('re-encoded more than four complete leaf paths');
    return original(target);
  });
  try {
    expect(build(new Set([root])).map((row) => row.key)).toEqual([root]);
    expect(build(new Set([first])).map((row) => row.key)).toEqual([
      root,
      first,
    ]);
    expect(build(new Set([middle])).at(-1)?.key).toBe(middle);
    const expanded = build(new Set());
    expect(expanded).toHaveLength(depth + 1);
    expect(expanded.at(-1)).toMatchObject({
      key: leaf,
      depth,
      hasChildren: false,
      draggable: false,
    });
    expect(build(new Set([root])).map((row) => row.key)).toEqual([root]);
  } finally {
    readKey.mockImplementation(original);
    graph.destroy();
  }
}, 30000);
