import { nodeSceneTarget, componentLayerId } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { encodeNativeSceneSnapshot } from '@repo/engine/serialization';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../_test-utils';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

function ShortcutHost() {
  useToolShortcuts();
  return <div />;
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('auto-layout keyboard commands', () => {
  it.each([false, true])(
    'Shift+A respects the panel lock decision, with another unlocked target=%s',
    async (mixed) => {
      const { doc, user } = await renderWithDoc(<ShortcutHost />, {
        setup: (workspace) => {
          const graph = workspace.getPages()[0]!.sceneGraph;
          attachSceneGraph(graph);
          graph.addNode({
            ...createNode('frame', { appearance: { locked: true } }),
            id: 'locked',
          });
          graph.addNode({ ...createNode('rect'), id: 'unlocked' });
          useSelectionStore
            .getState()
            .setSelection([
              nodeSceneTarget('locked'),
              ...(mixed ? [nodeSceneTarget('unlocked')] : []),
            ]);
        },
      });
      const graph = doc.getPages()[0]!.sceneGraph;
      const before = encodeNativeSceneSnapshot(graph, ['locked', 'unlocked']);
      doc.undo.stopCapturing();
      const undoCount = doc.undo.undoStackLength;
      await user.keyboard('{Shift>}a{/Shift}');
      await awaitWorkspaceActionsIdle(doc);
      expect(encodeNativeSceneSnapshot(graph, ['locked', 'unlocked'])).toEqual(
        before,
      );
      expect(doc.undo.undoStackLength).toBe(undoCount);
    },
  );

  it('Shift+A wraps a shape, nests an existing layout, and Option+Shift+A removes only the outer layout', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup: (workspace) => {
        const graph = workspace.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({
          ...createNode('rect', {
            transform: { x: 10, y: 20, width: 80, height: 40, rotation: 0 },
          }),
          id: 'shape',
        });
        useSelectionStore.getState().select(nodeSceneTarget('shape'));
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;

    await user.keyboard('{Shift>}a{/Shift}');
    await waitFor(() =>
      expect(graph.getNode('shape')?.parentId).not.toBeNull(),
    );
    const innerId = graph.getNode('shape')!.parentId!;
    expect(
      graph.getNode(innerId)?.components.children?.flexLayout,
    ).toBeTruthy();

    await user.keyboard('{Shift>}a{/Shift}');
    await waitFor(() =>
      expect(graph.getNode(innerId)?.parentId).not.toBeNull(),
    );
    const outerId = graph.getNode(innerId)!.parentId!;
    expect(
      graph.getNode(outerId)?.components.children?.flexLayout,
    ).toBeTruthy();
    expect(
      graph.getNode(innerId)?.components.children?.flexLayout,
    ).toBeTruthy();

    await user.keyboard('{Alt>}{Shift>}a{/Shift}{/Alt}');
    await waitFor(() =>
      expect(
        graph.getNode(outerId)?.components.children?.flexLayout,
      ).toBeUndefined(),
    );
    expect(
      graph.getNode(innerId)?.components.children?.flexLayout,
    ).toBeTruthy();
  });
  it.each([false, true])(
    'Shift+A skips virtual instance internals with eligible concrete target=%s',
    async (includeConcrete) => {
      const layerId = componentLayerId('protected-source-layer');
      const virtual = {
        kind: 'instance-layer',
        instanceId: 'instance',
        layerPath: [layerId],
      } as const;
      const { doc, user } = await renderWithDoc(<ShortcutHost />, {
        setup: (workspace) => {
          const graph = workspace.getPages()[0]!.sceneGraph;
          attachSceneGraph(graph);
          graph.addNode({
            ...createNode('frame', {
              componentSet: { defaultVariantId: 'variant', variantAxes: [] },
            }),
            id: 'set',
          });
          graph.addNode(
            {
              ...createNode('frame', { componentVariant: { coordinates: {} } }),
              id: 'variant',
            },
            'set',
          );
          graph.addNode(
            {
              ...createNode('rect', { componentLayer: { id: layerId } }),
              id: 'source-layer',
            },
            'variant',
          );
          graph.addNode({
            ...createNode('frame', {
              instance: { componentSetId: 'set', variantId: 'variant' },
              instanceOverrides: { properties: [] },
            }),
            id: 'instance',
          });
          graph.addNode({
            ...createNode('rect', { transform: { width: 20, height: 20 } }),
            id: 'eligible-shape',
          });
          useSelectionStore
            .getState()
            .setSelection(
              includeConcrete
                ? [virtual, nodeSceneTarget('eligible-shape')]
                : [virtual],
            );
        },
      });
      const graph = doc.getPages()[0]!.sceneGraph;
      const sourceBefore = graph.getNode('source-layer');
      const instanceBefore = graph.getNode('instance');
      doc.undo.stopCapturing();
      const undoCount = doc.undo.undoStackLength;
      await user.keyboard('{Shift>}a{/Shift}');
      if (includeConcrete) {
        await waitFor(() =>
          expect(graph.getNode('eligible-shape')!.parentId).not.toBeNull(),
        );
        expect(doc.undo.undoStackLength).toBe(undoCount + 1);
      } else {
        expect(doc.undo.undoStackLength).toBe(undoCount);
        expect([
          ...useSelectionStore.getState().selection.targets.values(),
        ]).toEqual([virtual]);
      }
      expect(graph.getNode('source-layer')).toEqual(sourceBefore);
      expect(graph.getNode('instance')).toEqual(instanceBefore);
    },
  );
});
