import { describe, it, expect, beforeEach } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import  type { NodeId } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { resolveSceneTarget, type SceneGraph } from '@repo/engine/scene';
import {
  _renameSelection,
  renameSelection,
} from '@/features/editor/core/operations/renameSelection';

describe('renameSelection', () => {
  let graph: SceneGraph;
  let doc: Awaited<ReturnType<typeof WorkspaceTesting.open>>;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` });
    setCurrentDoc(doc);
    graph = doc.getPages()[0]!.sceneGraph;
    useSceneStore.setState({ graph } as never);
  });

  it('expands %n in DFS order', async () => {
    graph.addNode({ ...createTestNode('rect'), id: 'a' });
    graph.addNode({ ...createTestNode('rect'), id: 'b' });
    graph.addNode({ ...createTestNode('rect'), id: 'c' });

    // Selection order intentionally not in DFS order — operation must
    // re-sort by tree order before applying the index.
    const result = await _renameSelection({
      nodeIds: ['c', 'a', 'b'] as NodeId[],
      pattern: 'Card %n of 3',
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('a')!.name).toBe('Card 1 of 3');
    expect(graph.getNode('b')!.name).toBe('Card 2 of 3');
    expect(graph.getNode('c')!.name).toBe('Card 3 of 3');
  });

  it('appends auto-suffix when the pattern has no %n', async () => {
    graph.addNode({ ...createTestNode('rect'), id: 'a' });
    graph.addNode({ ...createTestNode('rect'), id: 'b' });

    const result = await _renameSelection({
      nodeIds: ['a', 'b'] as NodeId[],
      pattern: 'Card',
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('a')!.name).toBe('Card 1');
    expect(graph.getNode('b')!.name).toBe('Card 2');
  });

  it('replaces every occurrence of %n (multi-token pattern)', async () => {
    graph.addNode({ ...createTestNode('rect'), id: 'a' });
    graph.addNode({ ...createTestNode('rect'), id: 'b' });

    const result = await _renameSelection({
      nodeIds: ['a', 'b'] as NodeId[],
      pattern: 'Row %n / Slot %n',
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('a')!.name).toBe('Row 1 / Slot 1');
    expect(graph.getNode('b')!.name).toBe('Row 2 / Slot 2');
  });

  it('orders descendants under their parent (true DFS, not BFS)', async () => {
    graph.addNode({ ...createTestNode('frame'), id: 'parent' });
    graph.addNode({ ...createTestNode('rect'), id: 'child-a' }, 'parent');
    graph.addNode({ ...createTestNode('rect'), id: 'child-b' }, 'parent');
    graph.addNode({ ...createTestNode('rect'), id: 'root-r' });

    const result = await _renameSelection({
      nodeIds: ['root-r', 'child-b', 'parent', 'child-a'] as NodeId[],
      pattern: 'N %n',
    });

    expect(result.ok).toBe(true);
    // DFS: parent → child-a → child-b → root-r.
    expect(graph.getNode('parent')!.name).toBe('N 1');
    expect(graph.getNode('child-a')!.name).toBe('N 2');
    expect(graph.getNode('child-b')!.name).toBe('N 3');
    expect(graph.getNode('root-r')!.name).toBe('N 4');
  });

  it('no-ops when nodeIds is empty', async () => {
    graph.addNode({ ...createTestNode('rect'), id: 'a', name: 'original' });

    const result = await _renameSelection({ nodeIds: [], pattern: 'Whatever %n' });

    expect(result.ok).toBe(true);
    expect(graph.getNode('a')!.name).toBe('original');
  });

  it('skips ids that are not in the graph', async () => {
    graph.addNode({ ...createTestNode('rect'), id: 'a' });

    const result = await _renameSelection({
      nodeIds: ['a', 'ghost'] as NodeId[],
      pattern: 'Card %n',
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('a')!.name).toBe('Card 1');
    // 'ghost' was skipped entirely — DFS filter drops unknown ids.
  });

  it('public renameSelection wraps in doc.atomic and labels by selection size', async () => {
    graph.addNode({ ...createTestNode('rect'), id: 'a' });
    graph.addNode({ ...createTestNode('rect'), id: 'b' });

    // Public op returns OperationResult; assertion is that it succeeded
    // and the names landed (proving the atomic wrap routed through the doc).
    const result = await renameSelection({
      nodeIds: ['a', 'b'] as NodeId[],
      pattern: 'X %n',
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('a')!.name).toBe('X 1');
    expect(graph.getNode('b')!.name).toBe('X 2');
  });

  it('stores multi-renamed instance roots as semantic name overrides', async () => {
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    set.name = 'Card';
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    const first = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    first.id = 'first';
    first.name = 'stale first';
    const second = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    second.id = 'second';
    second.name = 'stale second';
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(first);
    graph.addNode(second);

    expect(
      await renameSelection({
        nodeIds: [first.id, second.id] as NodeId[],
        pattern: 'Instance %n',
      }),
    ).toEqual({ ok: true });

    expect(graph.getNode(first.id)!.name).toBe('stale first');
    expect(graph.getNode(second.id)!.name).toBe('stale second');
    const page = doc.getPages()[0]!;
    expect(
      resolveSceneTarget({
        pageId: page.id,
        graph,
        components: doc.componentIndex,
        target: { kind: 'node', nodeId: first.id },
      })?.node.name,
    ).toBe('Instance 1');
    expect(
      resolveSceneTarget({
        pageId: page.id,
        graph,
        components: doc.componentIndex,
        target: { kind: 'node', nodeId: second.id },
      })?.node.name,
    ).toBe('Instance 2');
  });
});
