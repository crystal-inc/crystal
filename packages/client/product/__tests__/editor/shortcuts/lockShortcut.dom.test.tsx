import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderWithDoc } from '../../_test-utils';
import { isApplePlatform } from '@/shared/utils/keyboard';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';

function ShortcutHost() {
  useToolShortcuts();
  return null;
}

const META = isApplePlatform ? 'Meta' : 'Control';
const LOCK_KEYS = `{${META}>}{Shift>}l{/Shift}{/${META}}`;

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

async function fixture(selected: readonly string[]) {
  const rendered = await renderWithDoc(<ShortcutHost />, {
    setup(d) {
      const graph = d.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      for (const [id, x] of [
        ['a', 0],
        ['b', 200],
        ['c', 400],
      ] as const) {
        graph.addNode({
          ...createNode('rect', {
            transform: { x, y: 0, width: 100, height: 50, rotation: 0 },
          }),
          id,
        });
      }
      useSelectionStore.setState({
        selection: createSceneSelection(nodeSceneTargets(selected)),
      });
    },
  });
  rendered.doc.undo.stopCapturing();
  return rendered;
}

const graphOf = (doc: WorkspaceDoc) => doc.getPages()[0]!.sceneGraph;
const locked = (doc: WorkspaceDoc, id: string) =>
  graphOf(doc).getNode(id)!.components.appearance.locked;

describe('lock / unlock shortcut (Shift+Cmd/Ctrl+L)', () => {
  it('locks a mixed selection, unlocks it again, one undo step each', async () => {
    const { doc, user } = await fixture(['a', 'b']);
    graphOf(doc).updateComponent('b', 'appearance', { locked: true });
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;

    // Any unlocked member locks the whole selection.
    await user.keyboard(LOCK_KEYS);
    await awaitWorkspaceActionsIdle(doc);
    expect([locked(doc, 'a'), locked(doc, 'b')]).toEqual([true, true]);
    expect(locked(doc, 'c')).toBe(false);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    // A fully locked selection is still allowed its unlock.
    doc.undo.stopCapturing();
    await user.keyboard(LOCK_KEYS);
    await awaitWorkspaceActionsIdle(doc);
    expect([locked(doc, 'a'), locked(doc, 'b')]).toEqual([false, false]);
    expect(doc.undo.undoStackLength).toBe(baseline + 2);

    await doc.undo.undoAsync();
    expect([locked(doc, 'a'), locked(doc, 'b')]).toEqual([true, true]);
  });

  it('leaves every other selection action refused on a locked selection', async () => {
    const { doc, user } = await fixture(['a']);
    graphOf(doc).updateComponent('a', 'appearance', { locked: true });
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;

    await user.keyboard(`{${META}>}{Shift>}h{/Shift}{/${META}}`);
    await awaitWorkspaceActionsIdle(doc);
    expect(graphOf(doc).getNode('a')!.components.appearance.visible).toBe(true);
    expect(doc.undo.undoStackLength).toBe(baseline);
  });
});
