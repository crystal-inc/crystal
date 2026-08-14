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

async function renderChild(initial?: Partial<LayoutChildConfig>) {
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
        if (initial) {
          page.sceneGraph.updateComponent('child', 'layoutChild', {
            sizingAlongPrimary: 'fixed',
            sizingAlongCross: 'fixed',
            isAbsolute: false,
            ...initial,
          });
        }
      },
    },
  );
  const page = utils.doc.getPages()[0];
  const readChild = () =>
    page.sceneGraph.getNode('child')?.components.layoutChild;
  return { ...utils, readChild };
}

afterEach(() => cleanup());

describe('LayoutChildInputs — min/max size limits', () => {
  it('reveals the min/max inputs when the size-limit toggle is pressed', async () => {
    const { user } = await renderChild();
    // Collapsed by default (no clamp set).
    expect(screen.queryByLabelText('Max width')).toBeNull();

    await user.click(
      screen.getByRole('button', { name: 'Toggle size limits' }),
    );
    expect(screen.getByLabelText('Max width')).toBeTruthy();
    expect(screen.getByLabelText('Min width')).toBeTruthy();
    expect(screen.getByLabelText('Max height')).toBeTruthy();
    expect(screen.getByLabelText('Min height')).toBeTruthy();
  });

  it('writes a typed maxWidth to the child layoutChild', async () => {
    const { user, readChild } = await renderChild();
    await user.click(
      screen.getByRole('button', { name: 'Toggle size limits' }),
    );

    const input = screen.getByLabelText('Max width') as HTMLInputElement;
    await user.click(input);
    await user.type(input, '120');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(readChild()?.maxWidth).toBe(120));
  });

  it('clearing the field removes the clamp', async () => {
    // Starts open (a clamp is already set).
    const { user, readChild } = await renderChild({ maxWidth: 200 });
    expect(readChild()?.maxWidth).toBe(200);

    const input = screen.getByLabelText('Max width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.keyboard('{Enter}');

    await waitFor(() => expect(readChild()?.maxWidth).toBeUndefined());
  });
});
