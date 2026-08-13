import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { AutoLayoutDetails } from '@/features/editor/ui/properties/sections/AutoLayoutSection';
import type { LayoutConfig } from '@repo/engine/layout';
import { LocalScene } from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';

import { createTestNode } from '@repo/engine/testing';

const baseLayout: LayoutConfig = {
  mode: 'horizontal',
  gap: 8,
  paddingTop: 8,
  paddingRight: 8,
  paddingBottom: 8,
  paddingLeft: 8,
  primaryAxisAlign: 'min',
  crossAxisAlign: 'min',
  itemReverseZIndex: false,
  widthSizing: 'fixed',
  heightSizing: 'fixed',
};

async function renderDetails() {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={['a']} component={AutoLayoutDetails} />,
    {
      setup: (doc) => {
        const page = doc.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        setCurrentLocalScene(new LocalScene(page.sceneGraph));
        page.sceneGraph.addNode({
          ...createTestNode('frame', {
            children: { clipContent: true, layout: baseLayout },
          }),
          id: 'a',
        });
      },
    },
  );
  const page = utils.doc.getPages()[0];
  const readAlign = () =>
    page.sceneGraph.getNode('a')?.components.children?.layout?.primaryAxisAlign;
  return { ...utils, readAlign };
}

afterEach(() => {
  setCurrentLocalScene(null);
  cleanup();
});

describe('AutoLayout distribution control', () => {
  it('offers space-around and space-evenly and writes the picked mode', async () => {
    const { user, readAlign } = await renderDetails();

    // Defaults to "Packed" while the primary axis is a positional mode.
    const trigger = screen.getByRole('combobox', { name: 'Distribution' });
    expect(trigger.textContent).toContain('Packed');

    await user.click(trigger);
    // Both new modes are user-selectable.
    expect(screen.getByRole('option', { name: 'Space around' })).toBeTruthy();
    await user.click(screen.getByRole('option', { name: 'Space evenly' }));

    await waitFor(() => expect(readAlign()).toBe('space-evenly'));
  });

  it('reflects an active distribution mode on the trigger and can return to packed', async () => {
    const { user, readAlign } = await renderDetails();

    await user.click(screen.getByRole('combobox', { name: 'Distribution' }));
    await user.click(screen.getByRole('option', { name: 'Space around' }));
    await waitFor(() => expect(readAlign()).toBe('space-around'));

    const trigger = screen.getByRole('combobox', { name: 'Distribution' });
    expect(trigger.textContent).toContain('Space around');

    await user.click(trigger);
    await user.click(screen.getByRole('option', { name: 'Packed' }));
    // Packed maps back to the default positional mode.
    await waitFor(() => expect(readAlign()).toBe('min'));
  });
});
