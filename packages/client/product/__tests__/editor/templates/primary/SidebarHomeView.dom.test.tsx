import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { SidebarHomeView } from '@/features/editor/templates/primary/SidebarHomeView';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';

import { createTestNode } from '@repo/engine/testing';

vi.mock('@/features/editor/templates/primary/PrimaryNavContext', () => ({
  usePrimaryNav: () => ({ view: 'file', setView: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  useSelectionStore.getState().clearSelection();
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  vi.restoreAllMocks();
  delete HTMLElement.prototype.scrollIntoView;
});

/** Renders the view over a page holding a few layers, so the tree has content. */
function renderView() {
  return renderWithDoc(<SidebarHomeView />, {
    setup: (doc) => {
      const page = doc.getPages()[0];
      attachSceneGraph(page.sceneGraph);
      for (const name of ['Rect A', 'Rect B', 'Rect C']) {
        page.sceneGraph.addNode({ ...createTestNode('rect'), name });
      }
    },
  });
}

/** The one scrollable box in the view. */
function scroller(container: HTMLElement) {
  const found = [
    ...container.querySelectorAll<HTMLElement>('.overflow-y-auto'),
  ];
  expect(found).toHaveLength(1);
  return found[0];
}

describe('SidebarHomeView', () => {
  it('scrolls the layer tree only — the actions and tasks stay put', async () => {
    const { container } = await renderView();

    const scrollArea = scroller(container);
    const newChat = screen.getByRole('button', { name: 'New chat' });
    const tasksLabel = screen.getByText('Tasks');

    // A deep tree must never push the workspace actions or the task list out of
    // reach, so they sit ABOVE the scroll container, not inside it.
    expect(scrollArea.contains(newChat)).toBe(false);
    expect(scrollArea.contains(tasksLabel)).toBe(false);

    // …and the "Layers" heading labels the scrolling region from outside it.
    expect(scrollArea.contains(screen.getByText('Layers'))).toBe(false);
  });

  it('gives the tree the remaining height instead of its content height', async () => {
    const { container } = await renderView();
    const scrollArea = scroller(container);

    expect(scrollArea.classList.contains('flex-1')).toBe(true);
    expect(scrollArea.classList.contains('min-h-0')).toBe(true);

    // The fixed header must not be squeezed by a tall tree.
    const header = scrollArea.previousElementSibling as HTMLElement;
    expect(header.classList.contains('shrink-0')).toBe(true);
  });

  it('centers a canvas selection by scrolling only the Layers viewport', async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(performance.now());
      return 1;
    });

    const { container, doc } = await renderView();
    const selectedId = doc.getPages()[0]?.sceneGraph.getRootIds()[0];
    expect(selectedId).toBeDefined();
    const scrollArea = scroller(container);
    const selectedRow = container.querySelector<HTMLElement>(
      `[data-layer-id="${selectedId}"]`,
    );
    expect(selectedRow).not.toBeNull();

    Object.defineProperty(scrollArea, 'clientHeight', {
      configurable: true,
      value: 100,
    });
    scrollArea.scrollTop = 40;
    vi.spyOn(scrollArea, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 200,
      top: 200,
      right: 200,
      bottom: 300,
      left: 0,
      width: 200,
      height: 100,
      toJSON: () => ({}),
    });
    vi.spyOn(selectedRow!, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 420,
      top: 420,
      right: 200,
      bottom: 450,
      left: 0,
      width: 200,
      height: 30,
      toJSON: () => ({}),
    });

    act(() => {
      useSelectionStore.getState().select(selectedId!);
    });

    expect(scrollArea.scrollTop).toBe(225);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
