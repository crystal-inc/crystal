import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { AutoLayoutDetails } from '@/features/editor/ui/properties/sections/AutoLayoutSection';
import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import { LocalScene } from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';

import { createTestNode } from '@repo/engine/testing';

function makeLayout(direction: 'horizontal' | 'vertical'): FlexLayout {
  return {
    ...DEFAULT_FLEX_LAYOUT,
    direction,
    sizing: { horizontal: 'fixed', vertical: 'fixed' },
    distribution: { mode: 'packed', gap: 8 },
    padding: { top: 8, right: 8, bottom: 8, left: 8 },
  };
}

async function renderDetails(mode: 'horizontal' | 'vertical') {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={['a']} component={AutoLayoutDetails} />,
    {
      setup: (doc) => {
        const page = doc.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        setCurrentLocalScene(new LocalScene(page.sceneGraph));
        page.sceneGraph.addNode({
          ...createTestNode('frame', {
            children: { clipContent: true, flexLayout: makeLayout(mode) },
          }),
          id: 'a',
        });
      },
    },
  );
  const page = utils.doc.getPages()[0];
  const readCross = () =>
    page.sceneGraph.getNode('a')?.components.children?.flexLayout?.alignment
      .vertical;
  return { ...utils, readCross };
}

afterEach(() => {
  setCurrentLocalScene(null);
  cleanup();
});

describe('AutoLayout baseline cross-align cell', () => {
  it('reveals horizontal text baseline alignment only through advanced settings', async () => {
    const { user, readCross } = await renderDetails('horizontal');

    expect(
      screen.queryByRole('checkbox', { name: 'Text baseline alignment' }),
    ).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Distribution' })).toBeTruthy();
    expect(
      screen.queryByRole('combobox', { name: 'Inside stroke' }),
    ).toBeNull();
    expect(
      screen.queryByRole('combobox', { name: 'Canvas stacking' }),
    ).toBeNull();

    await user.click(
      screen.getByRole('button', {
        name: 'Show advanced auto layout options',
      }),
    );

    const baseline = screen.getByRole('checkbox', {
      name: 'Text baseline alignment',
    });
    expect(
      screen.getByRole('combobox', { name: 'Inside stroke' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('combobox', { name: 'Canvas stacking' }),
    ).toBeTruthy();

    await user.click(baseline);
    await waitFor(() => expect(readCross()).toBe('baseline'));
  });

  it('keeps text baseline alignment unavailable for a vertical layout', async () => {
    const { user } = await renderDetails('vertical');

    await user.click(
      screen.getByRole('button', {
        name: 'Show advanced auto layout options',
      }),
    );

    expect(
      screen.queryByRole('checkbox', { name: 'Text baseline alignment' }),
    ).toBeNull();
  });
});
