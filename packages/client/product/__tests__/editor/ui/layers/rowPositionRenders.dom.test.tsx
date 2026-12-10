import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { Layers } from '@/features/editor/ui/layers';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import * as importPlaceholder from '@/features/editor/core/hooks/useImportPlaceholder';
import { renderWithDoc } from '../../../_test-utils';

// Every row body reads its import state exactly once per render.
vi.mock('@/features/editor/core/hooks/useImportPlaceholder', async (actual) => {
  const module =
    await actual<
      typeof import('@/features/editor/core/hooks/useImportPlaceholder')
    >();
  return {
    ...module,
    useImportPlaceholder: vi.fn(module.useImportPlaceholder),
  };
});
const rowRenders = vi.mocked(importPlaceholder.useImportPlaceholder);

const docs: WorkspaceDoc[] = [];
const detachments: Array<() => void> = [];
afterEach(async () => {
  cleanup();
  for (const detach of detachments.splice(0)) detach();
  useActivePageStore.setState({ activePageId: null });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  setCurrentDoc(null);
  for (const doc of docs.splice(0)) await doc.destroy();
  vi.restoreAllMocks();
});

function positions() {
  return screen
    .getAllByRole('treeitem')
    .map((row) => [
      row.getAttribute('aria-label'),
      row.getAttribute('aria-posinset'),
      row.getAttribute('aria-setsize'),
    ]);
}

it('adds a layer without re-rendering the rows it shifts, keeping their positions exact', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(
    function (this: HTMLElement) {
      return this.getAttribute('role') === 'tree' ? 480 : 50_000;
    },
  );
  const rendered = await renderWithDoc(
    <Layers.Provider>
      <Layers.Tree />
    </Layers.Provider>,
    {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.batchUpdate(() => {
          for (let i = 0; i < 40; i++)
            page.sceneGraph.addNode({
              ...createTestNode('rect'),
              id: `n-${i}`,
              name: `Node ${i}`,
            });
        });
        detachments.push(attachSceneGraph(page.sceneGraph));
        useActivePageStore.setState({ activePageId: page.id });
      },
    },
  );
  docs.push(rendered.doc);
  const graph = rendered.doc.getPages()[0]!.sceneGraph;
  const before = positions();
  expect(before[0]).toEqual(['Node 39', '1', '40']);
  expect(before.length).toBeLessThan(40);

  rowRenders.mockClear();
  act(() =>
    graph.addNode({ ...createTestNode('rect'), id: 'new', name: 'Newest' }),
  );

  // Only the arriving row renders; every shifted row keeps its body.
  expect(rowRenders.mock.calls.map(([id]) => id)).toEqual(['new']);
  const after = positions();
  expect(after[0]).toEqual(['Newest', '1', '41']);
  after.forEach(([, posInSet, setSize], index) => {
    expect(posInSet).toBe(String(index + 1));
    expect(setSize).toBe('41');
  });
});
