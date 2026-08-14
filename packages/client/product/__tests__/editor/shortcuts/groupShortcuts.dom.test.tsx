import { nodeSceneTargets } from '@repo/engine/scene';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithDoc } from '../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { createNode } from '@repo/engine/nodes';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const selectionState = (ids: Iterable<string> = []) => ({
  selection: createSceneSelection(nodeSceneTargets(ids)),
});

/** Bare host that just installs the tool/keyboard shortcut listener. */
function ShortcutHost() {
  useToolShortcuts();
  return <input aria-label='outside-canvas' />;
}

// `keyboard.ts` resolves `isMac` from `navigator.platform` at module load. Use
// the corresponding userEvent meta key so the same suite passes on macOS,
// Linux CI, and Windows.
const META = navigator.platform.startsWith('Mac') ? 'Meta' : 'Control';

afterEach(() => {
  cleanup();
  useSelectionStore.setState(selectionState());
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('keyboard shortcuts: group / ungroup', () => {
  it('Cmd+G WRAPS the selection into a NEW group (children reparented, one undo entry)', async () => {
    const { doc } = await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'a',
        });
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'b',
        });
        useSelectionStore.setState(selectionState(['a', 'b']));
      },
    });

    const page = doc.getPages()[0];
    const baseline = doc.undo.undoStackLength;

    const user = userEvent.setup();
    await user.keyboard(`{${META}>}g{/${META}}`);

    // The two rects are reparented under a brand-new group (no longer at root).
    await waitFor(() =>
      expect(page.sceneGraph.getNode('a')!.parentId).not.toBeNull(),
    );

    const groupId = page.sceneGraph.getNode('a')!.parentId!;
    const group = page.sceneGraph.getNode(groupId)!;
    // WRAP, not convert: a NEW container of type 'group' owns the selection —
    // 'a' and 'b' keep their identity, they don't become a group.
    expect(group.type).toBe('group');
    expect(page.sceneGraph.getChildIds(groupId)).toEqual(
      expect.arrayContaining(['a', 'b']),
    );
    // The group is itself a root child (it took the selection's place).
    expect(page.sceneGraph.getRootIds()).toContain(groupId);
    // The whole wrap is exactly one undo entry.
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('Cmd+Shift+G ungroups a selected group (children promoted, group removed)', async () => {
    const { doc } = await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode('group', {
            transform: { x: 0, y: 0, width: 120, height: 20, rotation: 0 },
          }),
          id: 'g',
        });
        page.sceneGraph.addNode(
          {
            ...createNode('rect', {
              transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
            }),
            id: 'a',
          },
          'g',
        );
        page.sceneGraph.addNode(
          {
            ...createNode('rect', {
              transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
            }),
            id: 'b',
          },
          'g',
        );
        useSelectionStore.setState(selectionState(['g']));
      },
    });

    const page = doc.getPages()[0];

    const user = userEvent.setup();
    await user.keyboard(`{Shift>}{${META}>}g{/${META}}{/Shift}`);

    // The group is unwrapped: it disappears and its children are promoted to root.
    await waitFor(() => expect(page.sceneGraph.getNode('g')).toBeUndefined());
    expect(page.sceneGraph.getRootIds()).toEqual(
      expect.arrayContaining(['a', 'b']),
    );
  });
});
