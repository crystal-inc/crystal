import { afterEach, expect, it } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { Layers } from '@/features/editor/ui/layers';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import {
  containerIds,
  insertCollapsed,
} from '@/features/editor/core/layers/arrivingCollapsed';
import { renderWithDoc } from '../../../_test-utils';

const docs: WorkspaceDoc[] = [];
const detachments: Array<() => void> = [];
afterEach(async () => {
  cleanup();
  for (const detach of detachments.splice(0)) detach();
  useActivePageStore.setState({ activePageId: null });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  for (const doc of docs.splice(0)) await doc.destroy();
});

async function mountTree() {
  const rendered = await renderWithDoc(
    <Layers.Provider>
      <Layers.Tree />
    </Layers.Provider>,
    {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        // A seeded page: the one-time "only roots visible" collapse has run.
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'seed', name: 'Seed' });
        detachments.push(attachSceneGraph(page.sceneGraph));
        useActivePageStore.setState({ activePageId: page.id });
      },
    },
  );
  docs.push(rendered.doc);
  return { ...rendered, graph: rendered.doc.getPages()[0]!.sceneGraph };
}

const visible = (name: string) =>
  screen.queryByRole('treeitem', { name }) !== null;

function nest(prefix: string) {
  return [
    { ...createTestNode('frame'), id: `${prefix}-board`, name: `${prefix} board`, parentId: null },
    { ...createTestNode('frame'), id: `${prefix}-card`, name: `${prefix} card`, parentId: `${prefix}-board` },
    { ...createTestNode('rect'), id: `${prefix}-leaf`, name: `${prefix} leaf`, parentId: `${prefix}-card` },
  ];
}
const add = (graph: SceneGraph, nodes: ReturnType<typeof nest>) => {
  for (const node of nodes) graph.addNode(node, node.parentId);
};

it('shows imported content collapsed, while what the user makes stays expanded', async () => {
  const { doc, graph } = await mountTree();
  const imported = nest('Imported');
  await act(() =>
    insertCollapsed(containerIds(imported), () =>
      doc.atomic('Import web page', () => add(graph, imported)),
    ),
  );
  expect(visible('Imported board')).toBe(true);
  expect(visible('Imported card')).toBe(false);
  expect(visible('Imported leaf')).toBe(false);

  const made = nest('Made');
  await act(() => doc.atomic('Draw', () => add(graph, made)));
  expect(visible('Made card')).toBe(true);
  expect(visible('Made leaf')).toBe(true);
});
