import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { sceneTargetKey } from '@repo/engine/scene';
import { renderWithDoc } from '../../../_test-utils';
import { SidebarHomeView } from '@/features/editor/templates/primary/SidebarHomeView';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { nodeSceneTarget } from '@/features/editor/core/selection/sceneSelection';

const toggleWorkSpace = vi.hoisted(() => vi.fn());
const workSpaceOpen = vi.hoisted(() => ({ value: false }));

vi.mock('@/features/editor/templates/primary/WorkSpaceContext', () => ({
  useWorkSpace: () => ({
    open: workSpaceOpen.value,
    toggle: toggleWorkSpace,
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  workSpaceOpen.value = false;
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

    await user.click(screen.getByRole('button', { name: 'Variables' }));
    expect(toggleWorkSpace).toHaveBeenCalledTimes(1);

    // Marketplace, Assets and Plugins are gone — nothing ships behind them.
    for (const name of ['Marketplace', 'Assets', 'Plugins']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('offers the empty Tasks section a `+` instead of a placeholder sentence', async () => {
    const { user } = await renderView();

    expect(screen.queryByText('No tasks yet')).toBeNull();

    const add = screen.getByRole('button', { name: 'New task' });
    await user.click(add);

    expect(screen.getByRole('button', { name: 'Untitled chat' })).toBeTruthy();
    // The `+` stays put once the section has content — it is the section's
    // create affordance, not an empty state that disappears.
    expect(screen.getByRole('button', { name: 'New task' })).toBeTruthy();
  });

  it('does not leave a hole under an empty Tasks section', async () => {
    const { user } = await renderView();

    const row = () =>
      screen.getByRole('heading', { level: 2, name: 'Tasks' })
        .parentElement as HTMLElement;

    // Nothing renders under the label, so its bottom padding would only stack
    // onto the Layers label's leading space.
    expect(row().classList.contains('pb-2')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'New task' }));

    expect(row().classList.contains('pb-2')).toBe(true);
  });

  it('deletes a task through its context menu', async () => {
    const { user } = await renderView();

    await user.click(screen.getByRole('button', { name: 'New task' }));
    const task = screen.getByRole('button', { name: 'Untitled chat' });

    fireEvent.contextMenu(task);
    await user.click(await screen.findByText('Delete'));

    expect(screen.queryByRole('button', { name: 'Untitled chat' })).toBeNull();
  });

  it('renames a task through its context menu', async () => {
    const { user } = await renderView();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Untitled chat' }),
    );
    await user.click(await screen.findByText('Rename'));

    const input = screen.getByRole('textbox', { name: 'Task name' });
    await user.clear(input);
    await user.type(input, 'Refine hero{Enter}');

    expect(screen.getByRole('button', { name: 'Refine hero' })).toBeTruthy();
  });

  it('runs actions, tasks and layer rows at one type scale and ink', async () => {
    const { user } = await renderView();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    const rows = [
      screen.getByRole('button', { name: 'New chat' }),
      screen.getByRole('button', { name: 'Untitled chat' }),
      screen.getByRole('treeitem', { name: 'Rect A' }),
    ];

    for (const row of rows) {
      expect(row.classList.contains('text-section-label')).toBe(true);
      expect(row.classList.contains('text-menu-item')).toBe(false);
      expect(row.classList.contains('text-app-menu')).toBe(false);
    }
  });

  it('uses the layer selection surface for selected content rows', async () => {
    workSpaceOpen.value = true;
    const { user } = await renderView();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    const rows = [
      screen.getByRole('button', { name: 'New chat' }),
      screen.getByRole('button', { name: 'Variables' }),
      screen.getByRole('button', { name: 'Untitled chat' }),
    ];

    for (const row of rows) {
      expect(
        row.classList.contains(
          'aria-[pressed=true]:bg-[var(--panel-input-bg)]',
        ),
      ).toBe(true);
      expect(
        row.classList.contains('aria-[pressed=true]:bg-app-menu-selected'),
      ).toBe(false);
    }
  });

  it('starts root layer rows at the same inset as the Layers heading', async () => {
    await renderView();

    const headingContainer = screen.getByRole('heading', {
      level: 2,
      name: 'Layers',
    }).parentElement;
    const rootRows = screen.getByRole('tree').firstElementChild;

    expect(headingContainer?.classList.contains('px-2')).toBe(true);
    expect(rootRows?.classList.contains('px-2')).toBe(true);
    expect(rootRows?.classList.contains('px-5')).toBe(false);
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

    const { doc } = await renderView();
    const selectedId = doc.getPages()[0]?.sceneGraph.getRootIds()[0];
    expect(selectedId).toBeDefined();
    const scrollArea = screen.getByRole('region', { name: 'Layers' });
    const selectedRow = screen
      .getAllByRole('treeitem')
      .find(
        (row) =>
          row.dataset.layerKey === sceneTargetKey(nodeSceneTarget(selectedId!)),
      );
    expect(selectedRow).toBeDefined();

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
