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
import { LayerTreeProjector } from '@/features/editor/ui/layers/layerTreeProjection';
import { buildLayerTreeProjection, rowShape } from './_layerRows';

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

it('retains O(rows) references for 4096 nested frames and rebuilds only the changed path', () => {
  const depth = 4096;
  const graph = createStandaloneSceneGraph();
  graph.batchUpdate(() => {
    for (let i = 0; i < depth; i++)
      graph.addNode(
        { ...createTestNode('frame'), id: 'f' + i, name: 'Frame ' + i },
        i ? 'f' + (i - 1) : undefined,
      );
  });
  const components = createTestComponentIndex(graph);
  const projector = new LayerTreeProjector('page', graph, components);
  const none: ReadonlySet<SceneTargetKey> = new Set();
  try {
    expect(projector.project(['f0'], none)).toHaveLength(depth);
    // One own row plus one child link per slice; never a copy per ancestor.
    expect(projector.retainedReferences()).toBeLessThanOrEqual(2 * depth);
    graph.updateNode('f' + (depth - 1), { name: 'Renamed leaf' });
    projector.invalidateNodes(['f' + (depth - 1)]);
    const rows = projector.project(['f0'], none);
    expect(projector.stats.slicesBuilt).toBe(depth);
    expect(projector.stats.rowsProjected).toBe(depth);
    expect(projector.retainedReferences()).toBeLessThanOrEqual(2 * depth);
    expect(rowShape(rows)).toEqual(
      rowShape(
        buildLayerTreeProjection({
          graph,
          pageId: 'page',
          components,
          rootIds: ['f0'],
          collapsedKeys: none,
        }),
      ),
    );
    expect(rows.at(-1)?.node.name).toBe('Renamed leaf');
  } finally {
    projector.dispose();
    graph.destroy();
  }
}, 30000);
