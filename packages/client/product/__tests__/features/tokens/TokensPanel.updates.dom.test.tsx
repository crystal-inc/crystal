/** Selecting on the canvas while the Tokens panel is open leaves its rows alone. */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import {
  applyTokenToSelection,
  renderTokensPanel,
} from './_tokensPanelHarness';
import { addTestSet } from '../../_tokenTestUtils';

const drawn = vi.hoisted(() => [] as string[]);

vi.mock('@/features/tokens/panel/list/usePillModel', async (original) => {
  const real =
    await original<
      typeof import('@/features/tokens/panel/list/usePillModel')
    >();
  return {
    ...real,
    usePillModel: (entry: Parameters<typeof real.usePillModel>[0]) => {
      drawn.push(entry.token.path);
      return real.usePillModel(entry);
    },
  };
});

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: 'core',
    name: 'Core',
    tokens: Object.fromEntries(
      ['brand.primary', 'brand.accent', 'brand.muted'].map((name) => [
        name,
        { name, type: 'color', value: { type: 'color', source: '#3b5bfdff' } },
      ]),
    ),
  });
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState(useSelectionStore.getInitialState());
  useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
});

it('draws no token again for a new selection, and still acts on that selection', async () => {
  const { user, doc } = await renderTokensPanel({ setup: seed });
  const graph = doc.getPages()[0]!.sceneGraph;
  const [first, second] = [0, 200].map((x) =>
    createNode('rect', {
      transform: { x, y: 0, width: 100, height: 100, rotation: 0 },
    }),
  );
  act(() => {
    attachSceneGraph(graph);
    graph.addNode(first!);
    graph.addNode(second!);
  });
  const select = (nodeId: string) =>
    act(() => useSelectionStore.getState().select({ kind: 'node', nodeId }));
  expect(new Set(drawn).size).toBe(3);
  drawn.length = 0;

  select(first!.id);
  act(() => useSelectionStore.getState().clearSelection());
  select(second!.id);
  expect(drawn).toEqual([]);

  // Pressing and the menu follow the selection of now.
  const pill = () => screen.getByRole('button', { name: /^primary/ });
  fireEvent.contextMenu(pill());
  expect(
    screen.getAllByRole('menuitem', { name: /^Apply to/ }).length,
  ).toBeGreaterThan(0);
  await user.keyboard('{Escape}');
  drawn.length = 0;
  await applyTokenToSelection(user, pill());
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Unbind brand.primary' }),
    ).toBeTruthy(),
  );
  const bound = (id: string) =>
    Object.keys(graph.getNode(id)?.components.valueSources?.sources ?? {});
  expect(bound(first!.id)).toEqual([]);
  expect(bound(second!.id)).not.toEqual([]);
  expect(new Set(drawn)).toEqual(new Set(['brand.primary']));
});
