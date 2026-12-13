import { nodeSceneTargets, type SceneGraph } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { AlignDistributeSection } from '@/features/editor/ui/properties/sections/AlignDistributeSection';

const select = (ids: readonly string[]) =>
  useSelectionStore.setState({
    selection: createSceneSelection(nodeSceneTargets(ids)),
  });

afterEach(() => {
  cleanup();
  select([]);
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

/** An auto layout stack holding one rect per participation, ids `item-<n>`. */
function addStack(
  graph: SceneGraph,
  participations: readonly ('flow' | 'absolute')[],
) {
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
      children: { clipContent: true, flexLayout: DEFAULT_FLEX_LAYOUT },
    }),
    id: 'stack',
  });
  participations.forEach((participation, index) =>
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
          layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, participation },
        }),
        id: `item-${index}`,
      },
      'stack',
    ),
  );
}

const getGraph = (workspace: {
  getPages(): readonly { sceneGraph: SceneGraph }[];
}) => workspace.getPages()[0]!.sceneGraph;

describe('AlignDistributeSection', () => {
  it('Shift-click aligns each selected sibling block inside its own parent in one undo step', async () => {
    const ids = ['a-1', 'a-2', 'b-1'];
    const { doc, user } = await renderWithDoc(
      <AlignDistributeSection ids={ids} />,
      {
        setup(workspace) {
          const graph = workspace.getPages()[0]!.sceneGraph;
          attachSceneGraph(graph);
          for (const [frameId, x, width] of [
            ['A', 0, 200],
            ['B', 400, 300],
          ] as const) {
            graph.addNode({
              ...createNode('frame', {
                transform: { x, y: 0, width, height: 100, rotation: 0 },
              }),
              id: frameId,
            });
          }
          for (const [id, parent, x] of [
            ['a-1', 'A', 10],
            ['a-2', 'A', 50],
            ['b-1', 'B', 20],
          ] as const) {
            graph.addNode(
              {
                ...createNode('rect', {
                  transform: { x, y: 10, width: 20, height: 20, rotation: 0 },
                }),
                id,
              },
              parent,
            );
          }
          select(ids);
        },
      },
    );
    const graph = doc.getPages()[0]!.sceneGraph;
    const xs = () => ids.map((id) => graph.getNode(id)!.components.transform.x);
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('button', { name: 'Align right' }));
    await user.keyboard('{/Shift}');
    await awaitWorkspaceActionsIdle(doc);
    expect(xs()).toEqual([140, 180, 280]);
    doc.undo.undo();
    expect(xs()).toEqual([10, 50, 20]);
  });

  it('shows no strip for a lone child placed by auto layout', async () => {
    await renderWithDoc(<AlignDistributeSection ids={['item']} />, {
      setup(workspace) {
        const graph = workspace.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
            children: { clipContent: true, flexLayout: DEFAULT_FLEX_LAYOUT },
          }),
          id: 'stack',
        });
        graph.addNode(
          {
            ...createNode('rect', {
              transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
            }),
            id: 'item',
          },
          'stack',
        );
        select(['item']);
      },
    });
    expect(screen.queryByRole('button', { name: 'Align right' })).toBeNull();
  });

  it('keeps the strip but makes align unavailable, with the reason, when a selected layer is placed by auto layout', async () => {
    const ids = ['item-0', 'item-1'];
    const { doc, user } = await renderWithDoc(
      <AlignDistributeSection ids={ids} />,
      {
        setup(workspace) {
          const graph = getGraph(workspace);
          attachSceneGraph(graph);
          addStack(graph, ['flow', 'absolute']);
          select(ids);
        },
      },
    );
    const right = screen.getByRole('button', { name: 'Align right' });
    expect(right.getAttribute('aria-disabled')).toBe('true');
    await user.hover(right);
    expect(
      (
        await screen.findAllByText(
          'Placed by auto layout — set alignment on the frame',
        )
      ).length,
    ).toBeGreaterThan(0);
    const graph = doc.getPages()[0]!.sceneGraph;
    const before = graph.getNode('item-1')!.components.transform.x;
    await user.click(right);
    await awaitWorkspaceActionsIdle(doc);
    expect(graph.getNode('item-1')!.components.transform.x).toBe(before);
  });

  it('follows a layer that starts being placed by auto layout without a parent render', async () => {
    const { doc } = await renderWithDoc(
      <AlignDistributeSection ids={['item-0']} />,
      {
        setup(workspace) {
          const graph = getGraph(workspace);
          attachSceneGraph(graph);
          addStack(graph, ['absolute']);
          select(['item-0']);
        },
      },
    );
    expect(screen.getByRole('button', { name: 'Align right' })).toBeTruthy();
    const graph = doc.getPages()[0]!.sceneGraph;
    act(() => {
      graph.updateComponent('item-0', 'layoutChild', {
        participation: 'flow',
      });
    });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Align right' })).toBeNull(),
    );
  });

  it('shows Shift-click as unavailable while held when every layer is at page level', async () => {
    const ids = ['left', 'right'];
    const { doc, user } = await renderWithDoc(
      <AlignDistributeSection ids={ids} />,
      {
        setup(workspace) {
          const graph = getGraph(workspace);
          attachSceneGraph(graph);
          for (const [id, x] of [
            ['left', 0],
            ['right', 100],
          ] as const) {
            graph.addNode({
              ...createNode('rect', {
                transform: { x, y: 0, width: 20, height: 20, rotation: 0 },
              }),
              id,
            });
          }
          select(ids);
        },
      },
    );
    const graph = doc.getPages()[0]!.sceneGraph;
    const button = () => screen.getByRole('button', { name: 'Align right' });
    await user.hover(button());
    expect(button().getAttribute('aria-disabled')).toBeNull();
    await user.keyboard('{Shift>}');
    await waitFor(() =>
      expect(button().getAttribute('aria-disabled')).toBe('true'),
    );
    expect(
      (
        await screen.findAllByText(
          'These layers are on the page: no parent to align within',
        )
      ).length,
    ).toBeGreaterThan(0);
    await user.click(button());
    await awaitWorkspaceActionsIdle(doc);
    expect(graph.getNode('left')!.components.transform.x).toBe(0);
    await user.keyboard('{/Shift}');
    await waitFor(() =>
      expect(button().getAttribute('aria-disabled')).toBeNull(),
    );
    await user.click(button());
    await awaitWorkspaceActionsIdle(doc);
    expect(graph.getNode('left')!.components.transform.x).toBe(100);
  });
});
