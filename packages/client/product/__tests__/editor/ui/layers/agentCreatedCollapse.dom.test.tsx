import { afterEach, describe, expect, it } from 'vitest';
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

const AGENT = { kind: 'agent', runId: 'run-1', label: 'Agent' };
const visible = (name: string) => screen.queryByRole('treeitem', { name }) !== null;

function addNest(g: SceneGraph, prefix: string, parentId: string | null) {
  g.addNode({ ...createTestNode('frame'), id: prefix + '-board', name: prefix + ' board' }, parentId);
  g.addNode({ ...createTestNode('frame'), id: prefix + '-card', name: prefix + ' card' }, prefix + '-board');
  g.addNode({ ...createTestNode('rect'), id: prefix + '-leaf', name: prefix + ' leaf' }, prefix + '-card');
}

describe('Layers collapse of agent-created containers', () => {
  it('starts agent-created containers collapsed, nested ones included', async () => {
    const { doc, graph } = await mountTree();
    act(() => doc.ydoc.transact(() => addNest(graph, 'Agent', null), AGENT));
    expect(visible('Agent board')).toBe(true);
    expect(visible('Agent card')).toBe(false);
    expect(visible('Agent leaf')).toBe(false);
  });

  it.each(['separate batches', 'one batch'])(
    'expands user replacements for deleted agent containers with the same IDs (%s)',
    async (batching) => {
      const { doc, graph } = await mountTree();
      act(() => doc.ydoc.transact(() => addNest(graph, 'Shared', null), AGENT));
      expect(visible('Shared card')).toBe(false);
      const replace = () => {
        graph.removeNode('Shared-board');
        addNest(graph, 'Shared', null);
      };
      act(() => {
        if (batching === 'one batch') graph.batchUpdate(replace);
        else replace();
      });
      expect(visible('Shared card')).toBe(true);
      expect(visible('Shared leaf')).toBe(true);
    },
  );

  it('restores a collapsed row when Undo brings its node back', async () => {
    const { doc, graph } = await mountTree();
    act(() => doc.ydoc.transact(() => addNest(graph, 'Kept', null), AGENT));
    expect(visible('Kept card')).toBe(false);
    await act(() => doc.atomic('Delete', () => graph.removeNode('Kept-board')));
    expect(visible('Kept board')).toBe(false);
    await act(() => doc.undo.undo());
    expect(visible('Kept board')).toBe(true);
    expect(visible('Kept card')).toBe(false);
  });

  it('keeps user-created containers expanded, as before', async () => {
    const { graph } = await mountTree();
    act(() => addNest(graph, 'User', null));
    expect(visible('User board')).toBe(true);
    expect(visible('User card')).toBe(true);
    expect(visible('User leaf')).toBe(true);
  });

  it('collapses an agent container added inside an expanded user board', async () => {
    const { doc, graph } = await mountTree();
    act(() => addNest(graph, 'User', null));
    act(() =>
      doc.ydoc.transact(() => {
        graph.addNode({ ...createTestNode('frame'), id: 'a-frame', name: 'Agent frame' }, 'User-card');
        graph.addNode({ ...createTestNode('rect'), id: 'a-rect', name: 'Agent rect' }, 'a-frame');
      }, AGENT),
    );
    expect(visible('Agent frame')).toBe(true);
    expect(visible('Agent rect')).toBe(false);
    expect(visible('User leaf')).toBe(true);
  });
});
