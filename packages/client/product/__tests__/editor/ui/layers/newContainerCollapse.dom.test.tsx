import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTarget, type SceneGraph } from '@repo/engine/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import type { WorkspaceDoc } from '@repo/workspace';
import { Layers } from '@/features/editor/ui/layers';
import * as layerRowMetrics from '@/features/editor/ui/layers/layerRowMetrics';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { renderWithDoc } from '../../../_test-utils';

const docs: WorkspaceDoc[] = [];
const detachments: Array<() => void> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  cleanup();
  for (const detach of detachments.splice(0)) detach();
  useSelectionStore.getState().clearSelection();
  useActivePageStore.setState({ activePageId: null });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  for (const doc of docs.splice(0)) await doc.destroy();
});

async function mountTree(seed?: (graph: SceneGraph) => void) {
  const rendered = await renderWithDoc(
    <Layers.Provider>
      <Layers.Tree />
    </Layers.Provider>,
    {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        // A seeded page: the one-time "only roots visible" collapse has run.
        page.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'seed',
          name: 'Seed',
        });
        if (seed) page.sceneGraph.batchUpdate(() => seed(page.sceneGraph));
        detachments.push(attachSceneGraph(page.sceneGraph));
        useActivePageStore.setState({ activePageId: page.id });
      },
    },
  );
  docs.push(rendered.doc);
  return { ...rendered, graph: rendered.doc.getPages()[0]!.sceneGraph };
}

const AGENT = { kind: 'agent', runId: 'run-1', label: 'Agent' };
const visible = (name: string) =>
  screen.queryByRole('treeitem', { name }) !== null;

function addNest(g: SceneGraph, prefix: string, parentId: string | null) {
  g.addNode(
    {
      ...createTestNode('frame'),
      id: prefix + '-board',
      name: prefix + ' board',
    },
    parentId,
  );
  g.addNode(
    {
      ...createTestNode('frame'),
      id: prefix + '-card',
      name: prefix + ' card',
    },
    prefix + '-board',
  );
  g.addNode(
    { ...createTestNode('rect'), id: prefix + '-leaf', name: prefix + ' leaf' },
    prefix + '-card',
  );
}

describe('Layers collapse of new containers', () => {
  it('starts existing parents and nested containers folded, while leaving root leaves visible', async () => {
    const { user } = await mountTree((scene) => {
      addNest(scene, 'Cold', null);
    });
    const board = screen.getByRole('treeitem', { name: 'Cold board' });
    expect(board.getAttribute('aria-expanded')).toBe('false');
    expect(visible('Seed')).toBe(true);
    expect(visible('Cold card')).toBe(false);
    expect(visible('Cold leaf')).toBe(false);

    await user.click(board);
    await user.keyboard('{ArrowRight}');
    const card = screen.getByRole('treeitem', { name: 'Cold card' });
    expect(card.getAttribute('aria-expanded')).toBe('false');
    expect(visible('Cold leaf')).toBe(false);
  });

  it('starts agent containers folded and restores a folded row through Undo', async () => {
    const { doc, graph } = await mountTree();
    act(() => doc.ydoc.transact(() => addNest(graph, 'Agent', null), AGENT));
    expect(visible('Agent board')).toBe(true);
    expect(visible('Agent card')).toBe(false);
    expect(visible('Agent leaf')).toBe(false);

    await act(() =>
      doc.atomic('Delete', () => graph.removeNode('Agent-board')),
    );
    expect(visible('Agent board')).toBe(false);
    await act(() => doc.undo.undo());
    expect(visible('Agent board')).toBe(true);
    expect(visible('Agent card')).toBe(false);
  });

  it('starts user containers folded and reveals only selected ancestors while later agent inserts stay folded', async () => {
    const { doc, graph } = await mountTree((scene) => {
      scene.addNode({
        ...createTestNode('frame'),
        id: 'empty-board',
        name: 'Empty board',
      });
    });
    // This graph seeded while flat: its empty frame was not a collapsed row.
    act(() =>
      graph.addNode(
        {
          ...createTestNode('rect'),
          id: 'first-child',
          name: 'First child',
        },
        'empty-board',
      ),
    );
    expect(visible('First child')).toBe(true);

    act(() => addNest(graph, 'User', null));
    act(() => graph.batchUpdate(() => addNest(graph, 'Batch', null)));
    for (const prefix of ['User', 'Batch']) {
      expect(visible(`${prefix} board`)).toBe(true);
      expect(visible(`${prefix} card`)).toBe(false);
      expect(visible(`${prefix} leaf`)).toBe(false);
    }

    act(() =>
      useSelectionStore.getState().select(nodeSceneTarget('User-card')),
    );
    expect(visible('User card')).toBe(true);
    expect(visible('User leaf')).toBe(false);
    expect(visible('Batch card')).toBe(false);

    act(() =>
      useSelectionStore.getState().select(nodeSceneTarget('User-leaf')),
    );
    act(() =>
      doc.ydoc.transact(() => {
        graph.addNode(
          { ...createTestNode('frame'), id: 'a-frame', name: 'Agent frame' },
          'User-card',
        );
        graph.addNode(
          { ...createTestNode('rect'), id: 'a-rect', name: 'Agent rect' },
          'a-frame',
        );
      }, AGENT),
    );
    expect(visible('Agent frame')).toBe(true);
    expect(visible('Agent rect')).toBe(false);
    expect(visible('User leaf')).toBe(true);
  });

  it('leaves mounted rows alone when an agent adds a container inside a collapsed branch', async () => {
    const renders = vi.spyOn(layerRowMetrics, 'layerRowIndent');
    const { doc, graph } = await mountTree((scene) => {
      for (let i = 0; i < 48; i++) addNest(scene, `Existing ${i}`, null);
    });
    expect(screen.getAllByRole('treeitem')).toHaveLength(49);
    renders.mockClear();

    act(() =>
      doc.ydoc.transact(
        () => addNest(graph, 'Duplicate', 'Existing 0-card'),
        AGENT,
      ),
    );

    expect(visible('Duplicate board')).toBe(false);
    expect(screen.getAllByRole('treeitem')).toHaveLength(49);
    expect(renders.mock.calls).toHaveLength(0);
  });
});
