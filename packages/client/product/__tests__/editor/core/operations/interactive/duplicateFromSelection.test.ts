import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import { openEditorDoc } from '../../../../_editorDoc';
import { duplicateFromSelection } from '@/features/editor/core/operations/interactive/duplicateFromSelection';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

const slices = vi.hoisted(() => ({
  onYield: null as null | (() => void),
}));

vi.mock('@/shared/mainThreadWriteSlices', () => ({
  MAIN_THREAD_WRITE_SLICES: {
    budgetMs: 0,
    yield: async () => {
      const run = slices.onYield;
      slices.onYield = null;
      run?.();
    },
  },
}));

const cleanups: Array<() => void> = [];
afterEach(() => {
  slices.onYield = null;
  for (const fn of cleanups.splice(0).reverse()) fn();
  useSelectionStore.getState().setSelection([]);
});

it('Cmd+D selects the copies only while their page is still the one shown', async () => {
  const editor = await openEditorDoc('dup-from-selection');
  cleanups.push(editor.cleanup);
  const { doc, graph } = editor;
  await doc.atomic('seed', () =>
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      }),
      id: 'r',
    }),
  );
  const otherId = await doc.atomic('page', () => doc.addPage('Other'));
  const other = doc.getPages().find((page) => page.id === otherId)!.sceneGraph;
  useSelectionStore.getState().setSelection(nodeSceneTargets(['r']));
  let left = false;
  slices.onYield = () => {
    // The user switches page while the copies are written.
    left = true;
    cleanups.push(attachSceneGraph(other));
    useSelectionStore.getState().setSelection([]);
  };

  await duplicateFromSelection();

  expect(left).toBe(true);
  expect(graph.getChildIds(null)).toHaveLength(2);
  expect(useSelectionStore.getState().selection.targets.size).toBe(0);
});
