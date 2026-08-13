import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { LayoutChildInputs } from '@/features/editor/ui/properties/sections/LayoutChildInputs';
import type { LayoutConfig, LayoutChildConfig } from '@repo/engine/layout';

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

async function renderChild(primary: LayoutChildConfig['sizingAlongPrimary']) {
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
            children: { clipContent: true, layout: baseLayout },
          }),
          id: 'parent',
        });
        page.sceneGraph.addNode(
          { ...createTestNode('rect'), id: 'child' },
          'parent',
        );
        page.sceneGraph.updateComponent('child', 'layoutChild', {
          sizingAlongPrimary: primary,
          sizingAlongCross: 'fixed',
          isAbsolute: false,
        });
      },
    },
  );
  const page = utils.doc.getPages()[0];
  const readGrow = () =>
    page.sceneGraph.getNode('child')?.components.layoutChild?.primaryGrow;
  return { ...utils, readGrow };
}

afterEach(() => cleanup());

describe('LayoutChildInputs — flex-grow weight', () => {
  it('shows the Grow input only for a fill child', async () => {
    await renderChild('fill');
    expect(screen.getByLabelText('Grow')).toBeTruthy();
  });

  it('hides the Grow input for a fixed child', async () => {
    await renderChild('fixed');
    expect(screen.queryByLabelText('Grow')).toBeNull();
  });

  it('writes the typed weight to the child layoutChild.primaryGrow', async () => {
    const { user, readGrow } = await renderChild('fill');

    const input = screen.getByLabelText('Grow') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.keyboard('3');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(readGrow()).toBe(3));
  });
});
