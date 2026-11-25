import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { openEditorDoc } from '../../../_editorDoc';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) fn();
  useSelectionStore.getState().setSelection([]);
});

it('selects the copies only while their page is still the one shown', async () => {
  const editor = await openEditorDoc('dup-selection');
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
  let left = false;
  const result = await duplicateNodes(
    { nodeIds: ['r'] },
    undefined,
    undefined,
    {
      budgetMs: 0,
      yield: async () => {
        // The user switches page while the copies are written.
        if (left) return;
        left = true;
        cleanups.push(attachSceneGraph(other));
      },
    },
  );

  expect(result.ok).toBe(true);
  expect(left).toBe(true);
  expect(useSelectionStore.getState().selection.targets.size).toBe(0);
});
