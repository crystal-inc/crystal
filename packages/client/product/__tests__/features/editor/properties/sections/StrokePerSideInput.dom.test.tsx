import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
/**
 * Per-side rectangle stroke authoring — the property-panel UI that mirrors the
 * per-corner radius toggle. A rect stroke can flip its uniform width into four
 * independent top/right/bottom/left widths and back, each side individually
 * editable + variable-bindable (`{ kind:'borderSide', side, aspect:'width' }`).
 *
 * These tests drive the REAL `StrokeInputs` the way a user does (click the
 * link/unlink toggle, type into a side input) and assert against the committed
 * scene weight — not spies. Per-side is rect-only, so the toggle must be ABSENT
 * for a non-rect node and for a mixed multi-selection.
 */
import { uniformValue, perSideValue } from '@repo/shared';
import { describe, expect, it, afterEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { StrokeInputs } from '@/features/editor/ui/properties/sections/StrokeInputs';
import { createNode } from '@repo/engine/nodes';
import {
  createDefaultStroke,
  type Stroke,
  type StrokeWeight,
} from '@repo/paint';
import type { WorkspaceDoc } from '@repo/workspace';

import { createTestNode } from '@repo/engine/testing';

const TOGGLE_NAME = /per-side stroke width|uniform stroke width/i;

function weightOf(
  doc: WorkspaceDoc,
  id: string,
  i = 0,
): StrokeWeight | undefined {
  return doc.getPages()[0]!.sceneGraph.getNode(id)?.components.strokes?.strokes[
    i
  ]?.weight;
}

/** Render `StrokeInputs` over a fresh node carrying a single stroke of `weight`. */
async function setupStroke(
  type: 'rect' | 'ellipse',
  weight: StrokeWeight,
): Promise<{
  doc: WorkspaceDoc;
  user: Awaited<ReturnType<typeof renderWithDoc>>['user'];
  nodeId: string;
}> {
  const rendered = await renderWithDoc(<div />);
  const { doc, user } = rendered;
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);

  const node = createNode(type, {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    strokes: { strokes: [{ ...createDefaultStroke(), weight } as Stroke] },
  });
  page.sceneGraph.addNode(node);

  rendered.rerender(
    <PropertyPanelSelectionHarness ids={[node.id]} component={StrokeInputs} />,
  );
  return { doc, user, nodeId: node.id };
}

describe('StrokeInputs — per-side rectangle stroke', () => {
  afterEach(() => cleanup());

  it('toggling per-side on a uniform rect stroke expands to {4,4,4,4}', async () => {
    const { doc, user, nodeId } = await setupStroke('rect', uniformValue(4));
    expect(weightOf(doc, nodeId)).toEqual(uniformValue(4));

    const toggle = screen.getByRole('button', { name: TOGGLE_NAME });
    await user.click(toggle);

    await waitFor(() =>
      expect(weightOf(doc, nodeId)).toEqual(
        perSideValue({ top: 4, right: 4, bottom: 4, left: 4 }),
      ),
    );
  });

  it('editing the top side to 12 leaves the other sides at 4', async () => {
    const { doc, user, nodeId } = await setupStroke(
      'rect',
      perSideValue({ top: 4, right: 4, bottom: 4, left: 4 }),
    );

    const top = screen.getByLabelText('Stroke 1 width top') as HTMLInputElement;
    await user.click(top);
    await user.clear(top);
    await user.type(top, '12');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(weightOf(doc, nodeId)).toEqual(
        perSideValue({ top: 12, right: 4, bottom: 4, left: 4 }),
      ),
    );
  });

  it('toggling per-side → uniform collapses to a uniform of the top edge', async () => {
    const { doc, user, nodeId } = await setupStroke(
      'rect',
      perSideValue({ top: 12, right: 4, bottom: 4, left: 4 }),
    );

    const toggle = screen.getByRole('button', { name: TOGGLE_NAME });
    await user.click(toggle);

    await waitFor(() =>
      expect(weightOf(doc, nodeId)).toEqual(uniformValue(12)),
    );
  });

  it('a side edit is a single undo entry that restores the prior weight', async () => {
    const { doc, user, nodeId } = await setupStroke(
      'rect',
      perSideValue({ top: 4, right: 4, bottom: 4, left: 4 }),
    );
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;

    const top = screen.getByLabelText('Stroke 1 width top') as HTMLInputElement;
    await user.click(top);
    await user.clear(top);
    await user.type(top, '9');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(weightOf(doc, nodeId)).toEqual(
        perSideValue({ top: 9, right: 4, bottom: 4, left: 4 }),
      ),
    );
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    doc.undo.undo();
    await waitFor(() =>
      expect(weightOf(doc, nodeId)).toEqual(
        perSideValue({ top: 4, right: 4, bottom: 4, left: 4 }),
      ),
    );
  });

  it('the per-side toggle is ABSENT for a non-rect (ellipse) stroke', async () => {
    await setupStroke('ellipse', uniformValue(4));
    // The single width input is still there (byte-identical uniform path)…
    expect(screen.getByLabelText('Stroke 1 width')).toBeTruthy();
    // …but the per-side link/unlink toggle never appears for a non-rect node.
    expect(screen.queryByRole('button', { name: TOGGLE_NAME })).toBeNull();
  });

  it('the per-side toggle is ABSENT for a mixed multi-selection', async () => {
    const rendered = await renderWithDoc(<div />);
    const { doc } = rendered;
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);

    // Two rects with DIFFERENT stroke lists → the section reads Mixed, so no
    // per-side toggle (nor any width input) is offered.
    const a = createTestNode('rect', {
      strokes: {
        strokes: [{ ...createDefaultStroke(), weight: uniformValue(1) }],
      },
    });
    const b = createTestNode('rect', {
      strokes: {
        strokes: [{ ...createDefaultStroke(), weight: uniformValue(3) }],
      },
    });
    page.sceneGraph.addNode(a);
    page.sceneGraph.addNode(b);

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[a.id, b.id]}
        component={StrokeInputs}
      />,
    );

    expect(screen.queryByRole('button', { name: TOGGLE_NAME })).toBeNull();
  });
});
