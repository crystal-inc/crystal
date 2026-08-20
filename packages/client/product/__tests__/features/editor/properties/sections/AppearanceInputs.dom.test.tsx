import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { perCornerValue } from '@repo/shared';
import { useResolvedNodeTargets } from '@test/_sceneTargetTestUtils';
import { createPropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { AppearanceInputs } from '@/features/editor/ui/properties/sections/AppearanceInputs';

afterEach(cleanup);

/** Appearance with corner radius wired the way the panel wires it. */
function CornerHarness() {
  const targets = useResolvedNodeTargets(['rect']);
  const selection = createPropertyPanelSelection(targets);
  return (
    <AppearanceInputs selection={selection} cornerRadiusSelection={selection} />
  );
}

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

  it('reads Mixed when the corners disagree, not the top-left one', async () => {
    const rendered = await renderWithDoc(<div />);
    const page = rendered.doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        cornerRadius: {
          cornerRadius: perCornerValue({
            topLeft: 4,
            topRight: 0,
            bottomLeft: 0,
            bottomRight: 0,
          }),
        },
      }),
      id: 'rect',
    });
    rendered.rerender(<CornerHarness />);
    await rendered.user.click(screen.getByRole('button', { name: 'Appearance' }));

    // The field used to state the TOP-LEFT corner as though it were the value
    // of all four, so a genuine 4 and four corners of which one is 4 were the
    // same reading. It is empty now, and its placeholder says which.
    const input = screen.getByLabelText('Corner radius') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('Mixed');
  });

  it('states the value plainly when the corners agree', async () => {
    const rendered = await renderWithDoc(<div />);
    const page = rendered.doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        cornerRadius: {
          cornerRadius: perCornerValue({
            topLeft: 6,
            topRight: 6,
            bottomLeft: 6,
            bottomRight: 6,
          }),
        },
      }),
      id: 'rect',
    });
    rendered.rerender(<CornerHarness />);
    await rendered.user.click(screen.getByRole('button', { name: 'Appearance' }));

    const input = screen.getByLabelText('Corner radius') as HTMLInputElement;
    expect(input.value).toBe('6');
    expect(input.placeholder).not.toBe('Mixed');
  });
});
