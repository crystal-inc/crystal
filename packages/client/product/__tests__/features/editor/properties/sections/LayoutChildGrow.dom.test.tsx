import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { LayoutChildInputs } from '@/features/editor/ui/properties/sections/LayoutChildInputs';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexItemSizing,
} from '@repo/engine/layout';

import { createTestNode } from '@repo/engine/testing';

const baseLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
  distribution: { mode: 'packed' as const, gap: 8 },
  padding: { top: 8, right: 8, bottom: 8, left: 8 },
};

async function renderChild(
  primary: FlexItemSizing,
  wrap = false,
  component: typeof LayoutChildInputs = LayoutChildInputs,
  participation: 'flow' | 'absolute' = 'flow',
) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={['child']} component={component} />,
    {
      setup: (doc) => {
        const page = doc.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createTestNode('frame', {
            children: {
              clipContent: true,
              flexLayout: { ...baseLayout, wrap },
            },
          }),
          id: 'parent',
        });
        page.sceneGraph.addNode(
          { ...createTestNode('rect'), id: 'child' },
          'parent',
        );
        page.sceneGraph.updateComponent('child', 'layoutChild', {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: primary, vertical: 'fixed' },
          participation,
        });
      },
    },
  );
  return utils;
}

afterEach(() => cleanup());

describe('LayoutChildInputs — current Fill allocation', () => {
  it('does not expose obsolete weighted Grow for a fill child', async () => {
    await renderChild('fill');
    expect(screen.queryByLabelText('Grow')).toBeNull();
  });

  it('hides the Grow input for a fixed child', async () => {
    await renderChild('fixed');
    expect(screen.queryByLabelText('Grow')).toBeNull();
  });

  it('offers no cross-axis Fill while horizontal wrapping is active', async () => {
    const { user } = await renderChild('fixed', true, TransformInputs);

    await user.click(screen.getByRole('combobox', { name: 'Width sizing' }));
    expect(
      screen.getAllByRole('option').map((option) => option.textContent?.trim()),
    ).toEqual(['Fixed', 'Fill']);
    await user.keyboard('{Escape}');

    // Height keeps only Fixed, so it has no sizing chevron to open.
    expect(
      screen.queryByRole('combobox', { name: 'Height sizing' }),
    ).toBeNull();
  });

  it('offers no Fill for an absolute-positioned child', async () => {
    await renderChild('fixed', false, TransformInputs, 'absolute');

    // A rect offers no Hug either, so both axes are Fixed-only and chooserless.
    expect(screen.queryByRole('combobox', { name: 'Width sizing' })).toBeNull();
    expect(
      screen.queryByRole('combobox', { name: 'Height sizing' }),
    ).toBeNull();
  });
});
