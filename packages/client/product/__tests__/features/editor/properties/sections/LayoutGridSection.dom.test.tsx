import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { LayoutGridSection } from '@/features/editor/ui/properties/sections/LayoutGridSection';
import { createNode } from '@repo/engine/nodes';

/** Seed a single frame; render the section for it. */
async function renderFrame() {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness
      ids={['frame']}
      component={LayoutGridSection}
    />,
    {
      setup: (doc) => {
        const page = doc.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode('frame', {
            transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
          }),
          id: 'frame',
        });
      },
    },
  );
  const page = utils.doc.getPages()[0];
  const readGrids = () =>
    page.sceneGraph.getNode('frame')?.components.layoutGrids?.grids ?? [];
  return { ...utils, readGrids };
}

/** Add one grid via the "Add grid" picker's Columns option. */
async function addColumnsGrid(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByLabelText('Add grid'));
  await user.click(await screen.findByText('Columns'));
}

afterEach(() => cleanup());

describe('LayoutGridSection', () => {
  it('keeps the empty section closed, then adds, hides and removes a column grid', async () => {
    const { user, readGrids } = await renderFrame();
    const toggle = screen.getByRole('button', { name: 'Layout grid' });

    expect(screen.queryByText('No grids')).toBeNull();
    expect(toggle.querySelector('svg')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    await addColumnsGrid(user);
    await waitFor(() => {
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(toggle.querySelector('svg')).toBeTruthy();
      expect(screen.getByLabelText('Grid pattern')).toBeTruthy();
    });

    await waitFor(() => {
      const grids = readGrids();
      expect(grids).toHaveLength(1);
      expect(grids[0]?.pattern).toBe('columns');
      expect(grids[0]?.count).toBe(12);
    });

    const hide = screen.getByRole('button', { name: 'Hide grid' });
    expect(hide.hasAttribute('title')).toBe(false);
    await user.click(hide);
    await waitFor(() => expect(readGrids()[0]?.visible).toBe(false));

    await user.click(screen.getByRole('button', { name: 'Show grid' }));
    await waitFor(() => expect(readGrids()[0]?.visible).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Remove grid' }));
    await waitFor(() => expect(readGrids()).toHaveLength(0));
  });

  it('is HIDDEN for a non-container node (frame-level overlay only)', async () => {
    await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['rect']}
        component={LayoutGridSection}
      />,
      {
        setup: (doc) => {
          const page = doc.getPages()[0];
          attachSceneGraph(page.sceneGraph);
          page.sceneGraph.addNode({
            ...createNode('rect', {
              transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
            }),
            id: 'rect',
          });
        },
      },
    );
    expect(screen.queryByLabelText('Add grid')).toBeNull();
  });
});
