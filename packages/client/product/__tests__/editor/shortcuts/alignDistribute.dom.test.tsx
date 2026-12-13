import { nodeSceneTargets } from '@repo/engine/scene';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionShortcuts } from '@/features/editor/core/hooks/useSelectionShortcuts';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { createNode } from '@repo/engine/nodes';
import { isApplePlatform } from '@/shared/utils/keyboard';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const selectionState = (ids: Iterable<string> = []) => ({
  selection: createSceneSelection(nodeSceneTargets(ids)),
});

/** Bare host that just installs the shortcut listener. */
function ShortcutHost() {
  useSelectionShortcuts();
  return <input aria-label='outside-canvas' />;
}

const META = isApplePlatform ? 'Meta' : 'Control';

afterEach(() => {
  cleanup();
  useSelectionStore.setState(selectionState());
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('keyboard shortcuts: align/distribute', () => {
  it('aligns a single child to its frame and undoes the move', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup(workspace) {
        const graph = workspace.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        const frame = createNode('frame', {
          transform: { x: 300, y: 120, width: 200, height: 100, rotation: 0 },
        });
        graph.addNode(frame);
        graph.addNode(
          {
            ...createNode('rect', {
              transform: { x: 20, y: 30, width: 40, height: 16, rotation: 0 },
            }),
            id: 'child',
          },
          frame.id,
        );
        useSelectionStore.setState(selectionState(['child']));
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const position = () => graph.getNode('child')!.components.transform;
    await user.keyboard('{Alt>}d{/Alt}');
    await awaitWorkspaceActionsIdle(doc);
    expect(position()).toMatchObject({ x: 160, y: 30 });
    doc.undo.undo();
    expect(position()).toMatchObject({ x: 20, y: 30 });
  });

  it('uses the exact bounding-box start, end and vertical start for independent selections', async () => {
    const cases = [
      {
        key: 'a',
        nodes: [
          [10, 0, 10],
          [100, 0, 10],
        ],
        axis: 'x',
        expected: [10, 10],
      },
      {
        key: 'd',
        nodes: [
          [0, 0, 10],
          [50, 0, 20],
        ],
        axis: 'x',
        expected: [60, 50],
      },
      {
        key: 'w',
        nodes: [
          [0, 10, 10],
          [0, 100, 10],
        ],
        axis: 'y',
        expected: [10, 10],
      },
    ] as const;
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup(workspace) {
        const graph = workspace.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        for (const { key, nodes } of cases) {
          nodes.forEach(([x, y, width], index) => {
            graph.addNode({
              ...createNode('rect', {
                transform: { x, y, width, height: 10, rotation: 0 },
              }),
              id: `${key}${index}`,
            });
          });
        }
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    for (const { key, axis, expected } of cases) {
      const ids = [`${key}0`, `${key}1`];
      act(() => useSelectionStore.setState(selectionState(ids)));
      await user.keyboard(`{Alt>}${key}{/Alt}`);
      await awaitWorkspaceActionsIdle(doc);
      expect(
        ids.map((id) => graph.getNode(id)!.components.transform[axis]),
        key,
      ).toEqual(expected);
      if (key === 'a') expect(doc.undo.canUndo()).toBe(true);
    }
  });

  it('distributes an uneven middle node only once a third node is selected', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup(workspace) {
        const graph = workspace.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        for (const [id, x] of [
          ['a', 5],
          ['b', 50],
          ['c', 115],
        ] as const) {
          graph.addNode({
            ...createNode('rect', {
              transform: { x, y: 0, width: 10, height: 10, rotation: 0 },
            }),
            id,
          });
        }
        useSelectionStore.setState(selectionState(['a', 'b']));
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const x = (id: string) => graph.getNode(id)!.components.transform.x;
    const distribute = `{${META}>}{Alt>}h{/Alt}{/${META}}`;
    await user.keyboard(distribute);
    await awaitWorkspaceActionsIdle(doc);
    expect([x('a'), x('b'), x('c')]).toEqual([5, 50, 115]);

    act(() => useSelectionStore.setState(selectionState(['a', 'b', 'c'])));
    await user.keyboard(distribute);
    await awaitWorkspaceActionsIdle(doc);
    expect([x('a'), x('b'), x('c')]).toEqual([5, 60, 115]);
  });

  it('does not align while a textbox owns the key or when one node remains selected', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup(workspace) {
        const graph = workspace.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        for (const [id, x] of [
          ['a', 5],
          ['b', 50],
        ] as const) {
          graph.addNode({
            ...createNode('rect', {
              transform: { x, y: 0, width: 10, height: 10, rotation: 0 },
            }),
            id,
          });
        }
        useSelectionStore.setState(selectionState(['a', 'b']));
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const input = screen.getByRole('textbox', { name: 'outside-canvas' });
    const x = (id: string) => graph.getNode(id)!.components.transform.x;
    await user.click(input);
    expect(document.activeElement).toBe(input);
    await user.keyboard('{Alt>}a{/Alt}');
    await awaitWorkspaceActionsIdle(doc);
    expect([x('a'), x('b')]).toEqual([5, 50]);

    input.blur();
    expect(document.activeElement).toBe(document.body);
    act(() => useSelectionStore.setState(selectionState(['a'])));
    await user.keyboard('{Alt>}a{/Alt}');
    await awaitWorkspaceActionsIdle(doc);
    expect([x('a'), x('b')]).toEqual([5, 50]);
  });
});
