import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { StrokeInputs } from '@/features/editor/ui/properties/sections/StrokeInputs';
import { createNode } from '@repo/engine/nodes';
import { createDefaultStroke } from '@repo/paint';
import type { WorkspaceDoc } from '@repo/workspace';

async function setupStroke() {
  const rendered = await renderWithDoc(<div />);
  const { doc, user } = rendered;
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);

  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    strokes: { strokes: [createDefaultStroke()] },
  });
  page.sceneGraph.addNode(rect);

  rendered.rerender(
    <PropertyPanelSelectionHarness ids={[rect.id]} component={StrokeInputs} />,
  );
  return { doc, user, nodeId: rect.id };
}

function dashOf(doc: WorkspaceDoc, id: string) {
  return doc.getPages()[0]!.sceneGraph.getNode(id)?.components.strokes
    ?.strokes[0];
}

describe('StrokeInputs — dash controls', () => {
  it('Dashed sets a non-empty dashPattern; Custom edits the gap; Solid clears it', async () => {
    const { doc, user, nodeId } = await setupStroke();

    // Solid by default (a fresh stroke has no dash).
    expect(dashOf(doc, nodeId)?.dashPattern).toBeUndefined();

    await user.click(
      screen.getByRole('button', { name: 'More stroke options' }),
    );

    // Select "Dashed" → the scene node's stroke gains a dash array.
    await user.click(screen.getByRole('combobox', { name: 'Stroke 1 style' }));
    await user.click(screen.getByRole('option', { name: 'Dashed' }));
    await waitFor(() =>
      expect(dashOf(doc, nodeId)?.dashPattern).toEqual([8, 4]),
    );

    // Select "Custom" → dash/gap/offset inputs appear; edit the gap.
    await user.click(screen.getByRole('combobox', { name: 'Stroke 1 style' }));
    await user.click(screen.getByRole('option', { name: 'Custom' }));
    await user.click(screen.getByLabelText('Stroke 1 dash gap')); // read-only → editing
    const gap = screen.getByLabelText('Stroke 1 dash gap') as HTMLInputElement;
    await user.clear(gap);
    await user.type(gap, '12');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(dashOf(doc, nodeId)?.dashPattern?.[1]).toBe(12));

    // Select "Dotted" → a round-cap zero-lead pattern.
    await user.click(screen.getByRole('combobox', { name: 'Stroke 1 style' }));
    await user.click(screen.getByRole('option', { name: 'Dotted' }));
    await waitFor(() => {
      const s = dashOf(doc, nodeId);
      expect(s?.dashPattern?.[0]).toBe(0);
      expect(s?.dashCap).toBe('round');
    });

    // Select "Solid" → the pattern clears (empty = solid).
    await user.click(screen.getByRole('combobox', { name: 'Stroke 1 style' }));
    await user.click(screen.getByRole('option', { name: 'Solid' }));
    await waitFor(() => {
      const p = dashOf(doc, nodeId)?.dashPattern;
      expect(p === undefined || p.length === 0).toBe(true);
    });
  });
});
