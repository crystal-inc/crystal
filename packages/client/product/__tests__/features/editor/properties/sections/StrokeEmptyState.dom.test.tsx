import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { StrokeInputs } from '@/features/editor/ui/properties/sections/StrokeInputs';

afterEach(cleanup);

async function setupEmptyStroke() {
  const rendered = await renderWithDoc(<div />);
  const page = rendered.doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);

  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  page.sceneGraph.addNode(rect);
  rendered.rerender(
    <PropertyPanelSelectionHarness ids={[rect.id]} component={StrokeInputs} />,
  );
  return rendered;
}

describe('StrokeInputs — empty state', () => {
  it('keeps the empty section closed until its header action adds a stroke', async () => {
    const rendered = await setupEmptyStroke();
    const sectionToggle = screen.getByRole('button', { name: 'Stroke' });

    expect(screen.queryByText('No strokes')).toBeNull();
    expect(screen.queryByText('Add stroke')).toBeNull();
    expect(sectionToggle.getAttribute('aria-expanded')).toBe('false');

    await rendered.user.click(sectionToggle);
    expect(sectionToggle.getAttribute('aria-expanded')).toBe('false');

    await rendered.user.click(
      screen.getByRole('button', { name: 'Add stroke' }),
    );

    await waitFor(() => {
      expect(sectionToggle.getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByLabelText('Stroke 1 width')).toBeTruthy();
    });
  });
});
