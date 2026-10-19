import { useResolvedNodeTargets } from '@test/_sceneTargetTestUtils';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { perCornerValue } from '@repo/shared';
import { createPropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { AppearanceInputs } from '@/features/editor/ui/properties/sections/AppearanceInputs';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';

afterEach(cleanup);

/** Appearance with corner radius wired the way the panel wires it. */
function CornerHarness() {
  const targets = useResolvedNodeTargets(['rect']);
  const selection = createPropertyPanelSelection(targets);
  return (
    <AppearanceInputs
      selection={selection}
      cornerRadius={{
        selection,
        availability: selection.property(PROPERTY_TARGET.cornerRadius),
      }}
    />
  );
}

describe('AppearanceInputs', () => {
  it('starts open, opacity and corner radius in one row as in Figma', async () => {
    const rendered = await renderWithDoc(<div />);
    const page = rendered.doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'rect',
    });
    rendered.rerender(<CornerHarness />);

    const toggle = screen.getByRole('button', { name: 'Appearance' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const opacity = screen.getByLabelText('Opacity');
    const radius = screen.getByLabelText('Corner radius');
    const row = opacity.closest('.grid');
    expect(row?.contains(radius)).toBe(true);
    expect(screen.queryByRole('button', { name: 'Corner Radius' })).toBeNull();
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

    const input = screen.getByLabelText('Corner radius') as HTMLInputElement;
    expect(input.value).toBe('6');
    expect(input.placeholder).not.toBe('Mixed');
  });
});
