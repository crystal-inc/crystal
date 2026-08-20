import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { AppearanceInputs } from '@/features/editor/ui/properties/sections/AppearanceInputs';

afterEach(cleanup);

describe('AppearanceInputs', () => {
  it('starts collapsed and can still be expanded from its header', async () => {
    const rendered = await renderWithDoc(<div />);
    const page = rendered.doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    page.sceneGraph.addNode(rect);
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[rect.id]}
        component={AppearanceInputs}
      />,
    );

    const toggle = screen.getByRole('button', { name: 'Appearance' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText('Opacity')).toBeNull();

    await rendered.user.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText('Opacity')).toBeTruthy();
    // Blend mode is deliberately not offered — see TODO(blend-mode-ui).
    expect(screen.queryByRole('combobox', { name: 'Blend mode' })).toBeNull();
  });
});
