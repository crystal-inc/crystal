import { nodeSceneTargets } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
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
});
