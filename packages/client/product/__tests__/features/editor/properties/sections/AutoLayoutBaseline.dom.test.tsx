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
  it('shows the Baseline cell for a HORIZONTAL layout and writes vertical alignment', async () => {
    const { user, readCross } = await renderDetails('horizontal');

    const baseline = screen.getByRole('button', { name: 'Baseline' });
    expect(baseline).toBeTruthy();

    await user.click(baseline);
    await waitFor(() => expect(readCross()).toBe('baseline'));
  });

  it('hides the Baseline cell for a VERTICAL layout (host gating)', async () => {
    await renderDetails('vertical');
    expect(screen.queryByRole('button', { name: 'Baseline' })).toBeNull();
  });
});
