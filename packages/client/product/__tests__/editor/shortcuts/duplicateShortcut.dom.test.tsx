import { nodeSceneTarget } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../_test-utils';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { isApplePlatform } from '@/shared/utils/keyboard';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import {
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';

function ShortcutHost() {
  useToolShortcuts();
  return <div />;
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

/** The platform primary modifier: Cmd on Apple, Ctrl elsewhere. */
function pressDuplicate(): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'd',
    code: 'KeyD',
    ...(isApplePlatform ? { metaKey: true } : { ctrlKey: true }),
    bubbles: true,
    cancelable: true,
  });
  window.dispatchEvent(event);
  return event;
}

describe('duplicate keyboard command', () => {
  it('Cmd/Ctrl+D duplicates the selection as one undo step and selects the copy', async () => {
    const { doc } = await renderWithDoc(<ShortcutHost />, {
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
    const baseline = doc.undo.undoStackLength;

    const event = pressDuplicate();

    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(graph.getRootIds()).toHaveLength(2));
    const copyId = graph.getRootIds().find((id) => id !== 'shape')!;
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual([copyId]);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('suppresses the browser bookmark even with nothing selected', async () => {
    await renderWithDoc(<ShortcutHost />);
    expect(pressDuplicate().defaultPrevented).toBe(true);
  });
});
