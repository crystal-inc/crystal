import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../_test-utils';
import { SidebarHomeView } from '@/features/editor/templates/primary/SidebarHomeView';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';

const setView = vi.hoisted(() => vi.fn());

vi.mock('@/features/editor/templates/primary/PrimaryNavContext', () => ({
  usePrimaryNav: () => ({ view: 'file', setView }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

/** Renders the view over a page holding a few layers, so the tree has content. */
function renderView() {
  return renderWithDoc(<SidebarHomeView />, {
    setup: (doc) => {
      const page = doc.getPages()[0];
      attachSceneGraph(page.sceneGraph);
      for (const name of ['Rect A', 'Rect B', 'Rect C']) {
        page.sceneGraph.addNode({ ...createNode('rect'), name });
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
      layersRegion.contains(screen.getByRole('button', { name: 'Rect A' })),
    ).toBe(true);
  });
});
