import { afterEach, expect, it } from 'vitest';
import {
  nodeSceneTarget,
  nodeSceneTargets,
  sceneTargetKey,
} from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { removeNode } from '@/features/editor/core/operations/removeNode';
import { sceneSelectionTargets } from '@/features/editor/core/selection/sceneSelection';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { attachSelectionPruning } from '@/features/editor/core/workspace/selectionPruning';

afterEach(() => {
  useSelectionStore.getState().clearSelection();
  useSceneStore.setState({ graph: null });
  setCurrentDoc(null);
  creationPropertyMemory.reset('frame');
});

it.each(['removal', 'reparent'] as const)(
  'captures the remaining frame after %s while preserving the surviving primary',
  async (change) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `selection-capture-${crypto.randomUUID()}`,
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    let unsubscribe = () => {};
    try {
      setCurrentDoc(doc);
      useSceneStore.setState({ graph });
      await doc.atomic('Seed different frame sizes', () => {
        graph.addNode({
          ...createTestNode('frame', {
            transform: { width: 240, height: 160 },
          }),
          id: 'a',
        });
        graph.addNode({
          ...createTestNode('frame', {
            transform: { width: 320, height: 180 },
          }),
          id: 'b',
        });
        graph.addNode({ ...createTestNode('rect'), id: 'c' });
      });
      unsubscribe = attachSelectionPruning({
        pageId: page.id,
        sceneGraph: graph,
        components: doc.componentIndex,
      });
      creationPropertyMemory.capture('frame', { width: 220, height: 140 });
      useSelectionStore
        .getState()
        .setSelection(nodeSceneTargets(['a', 'b', 'c']));
      expect(creationPropertyMemory.get('frame')).toEqual({
        width: 220,
        height: 140,
      });
      const primaryKey = sceneTargetKey(nodeSceneTarget('a'));
      useSelectionStore.getState().restoreSelection({
        targets: nodeSceneTargets(['a', 'b', 'c']),
        primaryKey,
      });

      if (change === 'removal') {
        expect(await removeNode({ nodeIds: ['b'] })).toEqual({ ok: true });
      } else {
        await doc.atomic('Nest selected frame', () => graph.moveNode('b', 'a'));
        expect(graph.getNode('b')?.parentId).toBe('a');
      }

      const selection = useSelectionStore.getState().selection;
      expect(sceneSelectionTargets(selection)).toEqual(
        nodeSceneTargets(['a', 'c']),
      );
      expect(selection.primaryKey).toBe(primaryKey);
      expect(creationPropertyMemory.get('frame')).toEqual({
        width: 240,
        height: 160,
      });

      creationPropertyMemory.capture('frame', { width: 220, height: 140 });
      useSelectionStore
        .getState()
        .restoreSelection({ targets: nodeSceneTargets(['a']), primaryKey });
      expect(
        sceneSelectionTargets(useSelectionStore.getState().selection),
      ).toEqual(nodeSceneTargets(['a']));
      expect(creationPropertyMemory.get('frame')).toEqual({
        width: 220,
        height: 140,
      });
    } finally {
      unsubscribe();
      setCurrentDoc(null);
      await doc.destroy();
    }
  },
);
