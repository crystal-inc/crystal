import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { openEditorDoc } from '../../../_editorDoc';
import { nodeSceneTargets } from '@repo/engine/scene';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';
import { duplicateFromSelection } from '@/features/editor/core/operations/interactive/duplicateFromSelection';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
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

it('runs a second Cmd+D after the first, on what is selected by then', async () => {
  const editor = await openEditorDoc('dup-serial');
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
  useSelectionStore.getState().setSelection(nodeSceneTargets(['r']));
  let second: Promise<void> | null = null;
  const first = await duplicateNodes(
    { nodeIds: ['r'] },
    undefined,
    undefined,
    {
      budgetMs: 0,
      yield: async () => {
        // Cmd+D again while the first copy is still being written.
        second ??= duplicateFromSelection();
      },
    },
  );
  await second;
  expect(first.ok).toBe(true);
  const copy = first.ok ? first.data!.rootIds[0]! : '';
  const roots = [...graph.getChildIds(null)];
  expect(roots).toHaveLength(3);
  // The second duplicated the first's copy, which landed right after it.
  expect(roots.slice(0, 2)).toEqual(['r', copy]);
  const selected = eligibleSceneSelectionNodeIds(
    useSelectionStore.getState().selection,
  );
  expect([...(selected ?? [])]).toEqual([roots[2]]);
});
