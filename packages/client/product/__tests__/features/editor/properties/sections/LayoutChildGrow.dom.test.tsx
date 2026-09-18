import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { LayoutChildInputs } from '@/features/editor/ui/properties/sections/LayoutChildInputs';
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

async function renderChild(primary: FlexItemSizing, wrap = false) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness
      ids={['child']}
      component={LayoutChildInputs}
    />,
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

  it('disables cross-axis Fill while horizontal wrapping is active', async () => {
    await renderChild('fixed', true);

    // The visible label is the glyph-short "W" / "H" the inspector shows; the
    // accessible name says which sizing it is, because a layer also carries a
    // transform width and height and a one-letter name names neither.
    expect(
      screen
        .getByLabelText('Layout child width sizing')
        .getAttribute('aria-disabled'),
    ).toBeNull();
    expect(
      screen
        .getByLabelText('Layout child height sizing')
        .getAttribute('aria-disabled'),
    ).toBe('true');
  });
});
