import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { renderWithDoc } from '../../../_test-utils';
import { SidebarHomeView } from '@/features/editor/templates/primary/SidebarHomeView';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { nodeSceneTarget } from '@/features/editor/core/selection/sceneSelection';

const setView = vi.hoisted(() => vi.fn());

vi.mock('@/features/editor/templates/primary/PrimaryNavContext', () => ({
  usePrimaryNav: () => ({ view: 'file', setView }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useSelectionStore.getState().clearSelection();
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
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

describe('SidebarHomeView', () => {
  it('exposes workspace actions, task selection, and section headings semantically', async () => {
    const { user } = await renderView();

    expect(
      screen.getByRole('heading', { level: 2, name: 'Tasks' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Layers' }),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'New chat' }));

    expect(
      screen
        .getByRole('button', { name: 'Untitled chat' })
        .getAttribute('aria-pressed'),
    ).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Marketplace' }));
    expect(setView).toHaveBeenCalledWith('assets');
  });

  it('scrolls the layer tree only — the actions and tasks stay put', async () => {
    await renderView();

    const layersRegion = screen.getByRole('region', { name: 'Layers' });
    const newChat = screen.getByRole('button', { name: 'New chat' });
    const tasksHeading = screen.getByRole('heading', {
      level: 2,
      name: 'Tasks',
    });
    const layersHeading = screen.getByRole('heading', {
      level: 2,
      name: 'Layers',
    });

    // A deep tree must never push the workspace actions or the task list out of
    // reach, so they sit ABOVE the scroll container, not inside it.
    expect(layersRegion.contains(newChat)).toBe(false);
    expect(layersRegion.contains(tasksHeading)).toBe(false);

    // …and the "Layers" heading labels the scrolling region from outside it.
    expect(layersRegion.contains(layersHeading)).toBe(false);
    expect(
      layersRegion.contains(screen.getByRole('treeitem', { name: 'Rect A' })),
    ).toBe(true);
  });

  it('reveals a canvas selection by scrolling the Layers region', async () => {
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
    const scrollArea = screen.getByRole('region', { name: 'Layers' });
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
      useSelectionStore.getState().select(nodeSceneTarget(selectedId!));
    });

    expect(scrollArea.scrollTop).toBe(225);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
