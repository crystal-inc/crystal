/**
 * Integration test — each GROUP style property follows its explicit policy.
 *
 * A group is box-less, so Fill / Stroke / Corner Radius target compatible
 * descendants. Effects, transform, opacity, and blend are real group
 * properties. This renders the actual `PrimaryPropertiesPanel` for a
 * single-group selection — exercising the real `resolveStyleTargetIds` wiring
 * in `SelectionInspector`, not a duplicate — and asserts against `doc.scene`,
 * never callback spies.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { createDefaultFill, type Fill } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { nodeSceneTarget } from '@repo/engine/scene';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { renderWithDoc } from '../../../_test-utils';

afterEach(() => cleanup());

const solidFill = (r: number, g: number, b: number): Fill => ({
  ...createDefaultFill(),
  paint: { type: 'solid', color: { r, g, b, a: 1 } },
});

/**
 * Seed a group at a distinctive x=234 with two rect children. `childFills`
 * controls the paint: by default both children carry the SAME red fill, so the
 * Fill section is UNIFORM (its "Add fill" affordance appends + forwards). Pass
 * divergent fills to exercise the whole-section "Mixed" state instead.
 */
async function setupGroupSelection(
  childFills: { a: Fill; b: Fill } = {
    a: solidFill(1, 0, 0),
    b: solidFill(1, 0, 0),
  },
) {
  const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      const group = createNode('group', {
        transform: { x: 234, y: 0, width: 200, height: 200, rotation: 0 },
      });
      group.id = 'group-1';
      page.sceneGraph.addNode(group);

      const rectA = createNode('rect', {
        transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
        fills: { fills: [childFills.a] },
      });
      rectA.id = 'rect-a';
      page.sceneGraph.addNode(rectA, group.id);

      const rectB = createNode('rect', {
        transform: { x: 80, y: 80, width: 50, height: 50, rotation: 0 },
        fills: { fills: [childFills.b] },
      });
      rectB.id = 'rect-b';
      page.sceneGraph.addNode(rectB, group.id);

      attachSceneGraph(page.sceneGraph);
      useSelectionStore.getState().setSelection([nodeSceneTarget(group.id)]);

      // Close the seed's capture window so each edit is a fresh discrete action.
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
    expect(
      page.sceneGraph.getNode('rect-a')?.components.fills?.fills,
    ).toHaveLength(2);
    expect(
      page.sceneGraph.getNode('rect-b')?.components.fills?.fills,
    ).toHaveLength(2);
    // …the box-less group itself is never a paint target (no fills component)…
    expect(
      page.sceneGraph.getNode('group-1')?.components.fills,
    ).toBeUndefined();
    // …and the fan-out is a single undo step.
    expect(doc.undo.undoStackLength).toBe(before + 1);

    doc.undo.undo();
    expect(
      page.sceneGraph.getNode('rect-a')?.components.fills?.fills,
    ).toHaveLength(1);
    expect(
      page.sceneGraph.getNode('rect-b')?.components.fills?.fills,
    ).toHaveLength(1);
  });

  it('adding an effect targets the group itself in one undo entry', async () => {
    const { doc, user } = await setupGroupSelection();
    const page = doc.getPages()[0]!;

    const before = doc.undo.undoStackLength;
    // "Add effect" opens the type picker; picking "Drop Shadow" applies it.
    await user.click(screen.getByRole('button', { name: 'Add effect' }));
    await user.click(screen.getByRole('menuitem', { name: 'Drop Shadow' }));

    expect(
      page.sceneGraph.getNode('group-1')?.components.effects?.effects,
    ).toHaveLength(1);
    expect(
      page.sceneGraph.getNode('rect-a')?.components.effects?.effects,
    ).toHaveLength(0);
    expect(
      page.sceneGraph.getNode('rect-b')?.components.effects?.effects,
    ).toHaveLength(0);
    expect(doc.undo.undoStackLength).toBe(before + 1);

    doc.undo.undo();
    expect(
      page.sceneGraph.getNode('group-1')?.components.effects?.effects,
    ).toHaveLength(0);
    expect(
      page.sceneGraph.getNode('rect-a')?.components.effects?.effects,
    ).toHaveLength(0);
    expect(
      page.sceneGraph.getNode('rect-b')?.components.effects?.effects,
    ).toHaveLength(0);
  });

  it('editing corner radius targets compatible descendants and survives ungrouping', async () => {
    const { doc, user } = await setupGroupSelection();
    const page = doc.getPages()[0]!;
    // Corner radius lives in Appearance now, which is collapsed by default —
    // there is no category of its own to add it to.
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    await user.click(screen.getByRole('textbox', { name: 'Corner radius' }));
    const input = screen.getByRole('textbox', {
      name: 'Corner radius',
    }) as HTMLInputElement;

    await user.clear(input);
    await user.type(input, '12{Enter}');

    expect(
      page.sceneGraph.getNode('rect-a')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(12));
    expect(
      page.sceneGraph.getNode('rect-b')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(12));
    expect(
      page.sceneGraph.getNode('group-1')?.components.cornerRadius,
    ).toBeUndefined();

    page.sceneGraph.moveNode('rect-a', null);
    page.sceneGraph.moveNode('rect-b', null);
    page.sceneGraph.removeNode('group-1');
    expect(
      page.sceneGraph.getNode('rect-a')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(12));
    expect(
      page.sceneGraph.getNode('rect-b')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(12));
  });
});

describe('group paint forwarding — mixed children', () => {
  it("shows the whole-section Mixed state when the children's fills diverge", async () => {
    await setupGroupSelection({ a: solidFill(1, 0, 0), b: solidFill(0, 0, 1) });
    // The section swaps its "Add fill" affordance for the mixed-collapse one.
    expect(
      screen.getByRole('button', { name: 'Replace mixed fills' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add fill' })).toBeNull();
    // Two "Mixed" labels — the ui-kit swatch's built-in mixed glyph + the row label.
    expect(screen.getAllByText('Mixed').length).toBeGreaterThan(0);
  });

  it('collapsing the mixed fill forwards ONE fill to BOTH children in one undo, group untouched', async () => {
    const { doc, user } = await setupGroupSelection({
      a: solidFill(1, 0, 0),
      b: solidFill(0, 0, 1),
    });
    const page = doc.getPages()[0]!;

    const before = doc.undo.undoStackLength;
    await user.click(
      screen.getByRole('button', { name: 'Replace mixed fills' }),
    );

    // Both descendants collapse to exactly ONE fill (the divergence is gone)…
    expect(
      page.sceneGraph.getNode('rect-a')?.components.fills?.fills,
    ).toHaveLength(1);
    expect(
      page.sceneGraph.getNode('rect-b')?.components.fills?.fills,
    ).toHaveLength(1);
    expect(
      page.sceneGraph.getNode('rect-a')?.components.fills?.fills[0]?.paint,
    ).toEqual({
      type: 'solid',
      color: {
        r: 196 / 255,
        g: 196 / 255,
        b: 196 / 255,
        a: 1,
      },
    });
    expect(
      page.sceneGraph.getNode('rect-b')?.components.fills?.fills[0]?.paint,
    ).toEqual({
      type: 'solid',
      color: {
        r: 196 / 255,
        g: 196 / 255,
        b: 196 / 255,
        a: 1,
      },
    });
    // …the box-less group never becomes a paint target…
    expect(
      page.sceneGraph.getNode('group-1')?.components.fills,
    ).toBeUndefined();
    // …and the collapse is a single undo step.
    expect(doc.undo.undoStackLength).toBe(before + 1);

    doc.undo.undo();
    // Undo restores the original divergent fills on both children.
    expect(
      page.sceneGraph.getNode('rect-a')?.components.fills?.fills?.[0]?.paint,
    ).toEqual({
      type: 'solid',
      color: { r: 1, g: 0, b: 0, a: 1 },
    });
    expect(
      page.sceneGraph.getNode('rect-b')?.components.fills?.fills?.[0]?.paint,
    ).toEqual({
      type: 'solid',
      color: { r: 0, g: 0, b: 1, a: 1 },
    });
  });

  it('keeps the mixed row alive while a Document Color collapses every child', async () => {
    const { doc, user, container } = await setupGroupSelection({
      a: solidFill(1, 0, 0),
      b: solidFill(0, 0, 1),
    });
    const page = doc.getPages()[0]!;
    const swatch = container.querySelector('button.relative.overflow-hidden');
    if (!swatch) throw new Error('no mixed paint swatch');

    await user.click(swatch);
    await user.click(screen.getByRole('button', { name: 'Use #FF0000' }));

    expect(
      page.sceneGraph.getNode('rect-a')?.components.fills?.fills[0]?.paint,
    ).toEqual({
      type: 'solid',
      color: { r: 1, g: 0, b: 0, a: 1 },
    });
    expect(
      page.sceneGraph.getNode('rect-b')?.components.fills?.fills[0]?.paint,
    ).toEqual({
      type: 'solid',
      color: { r: 1, g: 0, b: 0, a: 1 },
    });
  });
});
