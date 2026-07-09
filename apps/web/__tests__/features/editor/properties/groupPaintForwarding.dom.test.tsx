/**
 * Integration test — a GROUP is a STYLE proxy over its children.
 *
 * A group is box-less (it owns no paint box, and no body to cast a shadow /
 * blur from). Selecting it and editing Fill / Stroke / Effects must forward the
 * edit DOWN to the group's paintable children, while transform / appearance
 * stay REAL group properties. This renders the actual `PrimaryPropertiesPanel`
 * for a single-group selection — exercising the real `resolveStyleTargetIds`
 * wiring in `SelectionInspector`, not a duplicate — and asserts against
 * `doc.scene` (the children's fills / effects), never callback spies.
 */
import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { createDefaultFill, type Fill } from '@repo/paint';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { renderWithDoc } from '../../../_test-utils';

afterEach(() => cleanup());

const solidFill = (r: number, g: number, b: number): Fill => ({
  ...createDefaultFill(),
  paint: { type: 'solid', color: { r, g, b, a: 1 } },
});

/**
 * Seed a group at a distinctive x=234 with two rect children carrying DIFFERENT
 * fills, select the group, render the properties panel.
 */
async function setupGroupSelection() {
  const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      const group = createNode('group', {
        transform: { x: 234, y: 0, width: 200, height: 200 },
      });
      group.id = 'group-1';
      page.sceneGraph.addNode(group);

      const rectA = createNode('rect', {
        transform: { x: 10, y: 10, width: 50, height: 50 },
        fills: { fills: [solidFill(1, 0, 0)] },
      });
      rectA.id = 'rect-a';
      page.sceneGraph.addNode(rectA, group.id);

      const rectB = createNode('rect', {
        transform: { x: 80, y: 80, width: 50, height: 50 },
        fills: { fills: [solidFill(0, 0, 1)] },
      });
      rectB.id = 'rect-b';
      page.sceneGraph.addNode(rectB, group.id);

      attachSceneGraph(page.sceneGraph);
      useSelectionStore.getState().setSelection([group.id]);

      // Close the seed's capture window so the edit each test performs is a
      // fresh discrete action — the >500ms gap a real user leaves between
      // creating nodes and editing them. The paint fan-out is now a plain
      // synchronous, undo-tracked `graph.batchUpdate` (matching the single-id
      // path), so without this boundary the edit would coalesce into the seed
      // writes and the "one undo entry" assertions would read one step short.
      doc.undo.stopCapturing();
    },
  });
  return rendered;
}

describe('group paint forwarding — property panel', () => {
  it('shows the Fill section for a selected group', async () => {
    await setupGroupSelection();
    // The Fill section renders (its "Add fill" affordance is present) even
    // though the group itself has no fills component. `getByRole` throws when
    // absent, so resolving it IS the presence assertion.
    expect(screen.getByRole('button', { name: 'Add fill' })).toBeTruthy();
  });

  it('the transform section still targets the GROUP, not its children', async () => {
    await setupGroupSelection();
    // X reads the group's own transform (234), not a child's local x (10 / 80).
    const xInput = screen.getByLabelText('X') as HTMLInputElement;
    expect(xInput.value).toBe('234');
  });

  it('adding a fill fans out to BOTH children in one undo entry, group untouched', async () => {
    const { doc, user } = await setupGroupSelection();
    const page = doc.getPages()[0]!;

    const before = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Add fill' }));

    // Both paintable descendants gained the fill…
    expect(page.sceneGraph.getNode('rect-a')?.components.fills?.fills).toHaveLength(2);
    expect(page.sceneGraph.getNode('rect-b')?.components.fills?.fills).toHaveLength(2);
    // …the box-less group itself is never a paint target (no fills component)…
    expect(page.sceneGraph.getNode('group-1')?.components.fills).toBeUndefined();
    // …and the fan-out is a single undo step.
    expect(doc.undo.undoStackLength).toBe(before + 1);

    doc.undo.undo();
    expect(page.sceneGraph.getNode('rect-a')?.components.fills?.fills).toHaveLength(1);
    expect(page.sceneGraph.getNode('rect-b')?.components.fills?.fills).toHaveLength(1);
  });

  it('adding an effect fans out to BOTH children in one undo entry, group untouched', async () => {
    const { doc, user } = await setupGroupSelection();
    const page = doc.getPages()[0]!;

    const before = doc.undo.undoStackLength;
    // "Add effect" opens the type picker; picking "Drop Shadow" applies it.
    await user.click(screen.getByRole('button', { name: 'Add effect' }));
    await user.click(screen.getByRole('button', { name: 'Drop Shadow' }));

    // Both paintable descendants gained the effect (a group has no body to cast
    // it from, so the edit lands where it renders — the children)…
    expect(page.sceneGraph.getNode('rect-a')?.components.effects?.effects).toHaveLength(1);
    expect(page.sceneGraph.getNode('rect-b')?.components.effects?.effects).toHaveLength(1);
    // …the box-less group itself never carries its OWN effects (no component)…
    expect(page.sceneGraph.getNode('group-1')?.components.effects).toBeUndefined();
    // …and the fan-out is a single undo step.
    expect(doc.undo.undoStackLength).toBe(before + 1);

    doc.undo.undo();
    expect(page.sceneGraph.getNode('rect-a')?.components.effects?.effects).toHaveLength(0);
    expect(page.sceneGraph.getNode('rect-b')?.components.effects?.effects).toHaveLength(0);
  });
});
