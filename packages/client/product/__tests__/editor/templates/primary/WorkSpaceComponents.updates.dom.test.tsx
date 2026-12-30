/** Working on the canvas while the Components panel is open leaves its rows alone. */
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createInstanceNode,
  createNode,
  type NodeId,
} from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkSpaceComponents } from '@/features/editor/templates/primary/WorkSpaceComponents';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { renderWithProductData } from '../../../_test-utils';

const rows = vi.hoisted(() => ({ drawn: 0 }));

vi.mock(
  '@/features/editor/ui/components-panel/useComponentDrag',
  async (original) => {
    const real =
      await original<
        typeof import('@/features/editor/ui/components-panel/useComponentDrag')
      >();
    return {
      ...real,
      // Every row asks for its drag once each time it is drawn.
      useComponentDrag: (
        onDrop: Parameters<typeof real.useComponentDrag>[0],
      ) => {
        rows.drawn += 1;
        return real.useComponentDrag(onDrop);
      },
    };
  },
);

function addComponent(doc: WorkspaceDoc, name: string) {
  const graph = doc.getPages()[0]!.sceneGraph;
  const set = {
    ...createTestNode('frame', {
      componentSet: { defaultVariantId: '', variantAxes: [] },
    }),
    name,
  };
  graph.addNode(set);
  const variant = {
    ...createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    }),
    name: 'Default',
  };
  graph.addNode(variant, set.id);
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: variant.id,
  });
  return { set, variant };
}

/** Longer than the panel waits before it reads the document again. */
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 260)));

afterEach(() => {
  cleanup();
  useSelectionStore.getState().setSelection([]);
  localStorage.clear();
});

it('draws a component again only when something about it changed', async () => {
  let card!: ReturnType<typeof addComponent>;
  const { doc, user } = await renderWithProductData(
    <WorkSpaceComponents rootName='Design system' projectName={null} />,
    {
      setup: (doc) => {
        card = addComponent(doc, 'Card');
        addComponent(doc, 'Badge');
        addComponent(doc, 'Avatar');
      },
    },
  );
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  await settle();
  rows.drawn = 0;

  // An edit elsewhere on the page.
  const layer = createNode('rect');
  act(() => {
    useActivePageStore.getState().setActivePageId(page.id);
    graph.addNode(layer);
  });
  await settle();
  act(() => graph.updateComponent(layer.id, 'transform', { x: 40 }));
  await settle();
  expect(rows.drawn).toBe(0);

  // A selection: only the row it lights.
  const select = (id: string) =>
    act(() =>
      useSelectionStore
        .getState()
        .setSelection([nodeSceneTarget(id as NodeId)]),
    );
  select(layer.id);
  expect(rows.drawn).toBe(0);
  select(card.set.id);
  expect(rows.drawn).toBe(1);
  expect(
    screen.getByRole('button', { name: /^Card/ }).getAttribute('aria-current'),
  ).toBe('true');

  // One more instance: only the row that counts it.
  rows.drawn = 0;
  act(() => {
    graph.addNode(
      createInstanceNode({
        componentSetId: card.set.id,
        variantId: card.variant.id,
        transform: card.variant.components.transform,
      }),
    );
  });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Card/ }).textContent).toBe(
      'Card1',
    ),
  );
  expect(rows.drawn).toBe(1);

  // An open preview still follows the component it shows.
  await user.click(screen.getByRole('button', { name: /^Card/ }));
  const preview = await screen.findByRole('dialog', {
    name: 'Component preview',
  });
  const picture = () => preview.querySelector('img')?.getAttribute('src');
  await waitFor(() => expect(picture()).toBeTruthy());
  const before = picture();
  act(() =>
    graph.updateComponent(card.variant.id, 'transform', { width: 321 }),
  );
  await waitFor(() => expect(picture()).not.toBe(before));
});
