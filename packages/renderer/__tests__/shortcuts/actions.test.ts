import { describe, expect, it } from 'vitest';
import { createInstanceNode, hasComponent } from '@repo/engine/nodes';
import { createStandaloneSceneGraph, createTestNode } from '@repo/engine/testing';
import { handleDelete } from '../../src/shortcuts/actions';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';

function sceneWithUsedVariant() {
  const graph = createStandaloneSceneGraph();
  const set = createTestNode('frame', {
    component: { isComponent: true },
    componentSet: { defaultVariantId: 'placeholder' },
  });
  graph.addNode(set);
  const variant = createTestNode('frame', {
    component: { isComponent: true },
  });
  graph.addNode(variant, set.id);
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: variant.id,
  });
  const child = createTestNode('rect');
  graph.addNode(child, variant.id);
  const instance = createInstanceNode({
    transform: { x: 250, y: 0, width: 100, height: 100, rotation: 0 },
    mainComponentId: set.id,
    activeVariantId: variant.id,
  });
  graph.addNode(instance);
  return { graph, set, variant, child, instance };
}

function deleteContext(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  selectedIds: Set<string>,
  options: { rejectCommit?: boolean; beforeAction?: () => void } = {},
) {
  const commitLabels: string[] = [];
  const clearedLocks: string[] = [];
  const state = {
    getSelection: () => ({
      selectedIds,
      hoveredId: null,
      dropTargetFrameId: null,
    }),
    getGraph: () => graph,
    removeNode: (id: string) => graph.removeNode(id),
    clearLock: (id: string) => clearedLocks.push(id),
    deselect: (id: string) => selectedIds.delete(id),
    clearSelection: () => selectedIds.clear(),
    commit: async (
      label: string,
      action: (scene: typeof graph) => void | Promise<void>,
    ) => {
      commitLabels.push(label);
      if (options.rejectCommit) throw new Error('commit failed');
      options.beforeAction?.();
      await action(graph);
    },
  };
  return {
    context: { state } as unknown as SharedEngineContext,
    commitLabels,
    clearedLocks,
  };
}

describe('handleDelete', () => {
  it('commits source deletion and dependent-instance detach as one Delete action', async () => {
    const { graph, variant, child, instance } = sceneWithUsedVariant();
    const fixture = deleteContext(graph, new Set([variant.id]));

    await handleDelete(fixture.context);

    expect(fixture.commitLabels).toEqual(['Delete']);
    expect(graph.getNode(variant.id)).toBeUndefined();
    expect(hasComponent(graph.getNode(instance.id)!, 'instance')).toBe(false);
    expect(fixture.clearedLocks).toEqual([child.id, variant.id]);
    expect(fixture.context.state.getSelection().selectedIds.size).toBe(0);
  });

  it('keeps the selection and graph intact when the Delete commit fails', async () => {
    const { graph, variant, instance } = sceneWithUsedVariant();
    const selectedIds = new Set([variant.id]);
    const fixture = deleteContext(graph, selectedIds, { rejectCommit: true });

    await expect(handleDelete(fixture.context)).rejects.toThrow('commit failed');

    expect(graph.getNode(variant.id)).toBeDefined();
    expect(hasComponent(graph.getNode(instance.id)!, 'instance')).toBe(true);
    expect(selectedIds).toEqual(new Set([variant.id]));
  });

  it('deletes the selection captured at keypress even if selection changes while the commit waits', async () => {
    const { graph, variant } = sceneWithUsedVariant();
    const unrelated = createTestNode('rect');
    graph.addNode(unrelated);
    const selectedIds = new Set([variant.id]);
    const fixture = deleteContext(graph, selectedIds, {
      beforeAction: () => {
        selectedIds.clear();
        selectedIds.add(unrelated.id);
      },
    });

    await handleDelete(fixture.context);

    expect(graph.getNode(variant.id)).toBeUndefined();
    expect(graph.getNode(unrelated.id)).toBeDefined();
    expect(selectedIds).toEqual(new Set([unrelated.id]));
  });
});
