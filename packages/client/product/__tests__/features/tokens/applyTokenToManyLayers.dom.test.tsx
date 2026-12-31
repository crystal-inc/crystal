import { type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useApplyToken } from '@/features/tokens/shared/hooks/useApplyToken';
import { useUnbindToken } from '@/features/tokens/shared/hooks/useUnbindToken';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import { addTestSet } from '../../_tokenTestUtils';

afterEach(() => {
  cleanup();
  clearAllToasts();
  useSelectionStore.getState().clearSelection();
  useActivePageStore.getState().setActivePageId(null);
});

/** Apply a radius to `count` selected layers, then remove it from them. */
async function applyAndUnbind(count: number) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `apply-many-${count}`,
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const detach = attachSceneGraph(graph);
  useActivePageStore.getState().setActivePageId(page.id);
  let transactions = 0;
  const count1 = (transaction: { changed: ReadonlyMap<unknown, unknown> }) => {
    if (transaction.changed.size > 0) transactions++;
  };
  try {
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        round: {
          name: 'round',
          type: 'borderRadius',
          value: { type: 'borderRadius', source: '12' },
        },
      },
    });
    const layers = Array.from({ length: count }, () => createNode('rect'));
    await doc.atomic('Add', () => {
      for (const layer of layers) graph.addNode(layer);
    });
    const radii = () =>
      new Set(
        layers.map(({ id }) =>
          JSON.stringify(graph.getNode(id)!.components.cornerRadius),
        ),
      );
    const bound = () =>
      layers.filter(
        ({ id }) =>
          Object.keys(graph.getNode(id)!.components.valueSources?.sources ?? {})
            .length > 0,
      ).length;
    useSelectionStore
      .getState()
      .setSelection(layers.map(({ id }) => nodeSceneTarget(id)));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const apply = renderHook(() => useApplyToken(), { wrapper });
    const unbind = renderHook(() => useUnbindToken(), { wrapper });
    const token = { name: 'round', type: 'borderRadius' } as const;

    doc.ydoc.on('afterTransaction', count1);
    let applied: unknown;
    await act(async () => {
      applied = await apply.result.current(token);
    });
    const afterApply = {
      applied,
      transactions,
      radii: [...radii()],
      bound: bound(),
    };
    transactions = 0;
    let removed: unknown;
    await act(async () => {
      removed = await unbind.result.current(token);
    });
    const afterUnbind = { removed, transactions, bound: bound() };
    doc.ydoc.off('afterTransaction', count1);
    await act(async () => {
      await doc.undo.undoAsync();
    });
    const boundAfterUndo = bound();
    apply.unmount();
    unbind.unmount();
    return { afterApply, afterUnbind, boundAfterUndo };
  } finally {
    detach();
    setCurrentDoc(null);
    await doc.destroy();
  }
}

it('a token goes on and off a selection in as many document transactions for 24 layers as for 4', async () => {
  const few = await applyAndUnbind(4);
  const many = await applyAndUnbind(24);

  expect(many.afterApply).toMatchObject({
    applied: { applied: 24, skipped: 0, total: 24 },
    bound: 24,
  });
  expect(many.afterApply.radii).toEqual(few.afterApply.radii);
  expect(many.afterApply.radii).toHaveLength(1);
  expect(many.afterUnbind).toMatchObject({
    removed: { removed: 24, total: 24 },
    bound: 0,
  });
  expect(many.boundAfterUndo).toBe(24);
  expect(few.afterApply.transactions).toBeGreaterThan(0);
  expect(many.afterApply.transactions).toBe(few.afterApply.transactions);
  expect(many.afterUnbind.transactions).toBe(few.afterUnbind.transactions);
});
