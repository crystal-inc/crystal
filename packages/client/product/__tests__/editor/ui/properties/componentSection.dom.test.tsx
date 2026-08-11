/**
 * Integration test — grouped per-axis VARIANT dropdowns in the property panel's
 * ComponentSection (C1). Renders the section for a real instance backed by a
 * `Size × State` component set and drives the custom `Select` the way a user
 * does, asserting against `doc.scene` (the instance's resolved `variantId`),
 * never callback spies.
 *
 * Covers:
 *  - a `Size × State` set → an instance shows TWO labelled dropdowns.
 *  - changing `State` resolves `variantId` to the matching variant.
 *  - an untouched instance takes the size of the variant an axis change lands on.
 *  - an OPAQUE set (=-free variant names) → the flat variant selector fallback.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { ComponentSection } from '@/features/editor/ui/properties/sections/ComponentSection';
import { establishVariantIdentityFromNames } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderWithDoc } from '../../../_test-utils';
import { PropertyPanelSelectionHarness } from '../../../_sceneTargetTestUtils';

afterEach(cleanup);

/** Build a component set from a single frame + variants (one per `names` entry,
 *  or a single default variant when `names` is null), optionally renaming each to
 *  a grid name, then create one instance. */
async function seedSet(
  doc: WorkspaceDoc,
  names: string[] | null,
): Promise<{ setId: string; variantIds: string[]; instanceId: string }> {
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);

  const f = await insertNode({
    parentId: null,
    node: {
      type: 'frame',
      components: {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      },
    } as never,
  });
  const c = await createComponent({ nodeIds: [f.data!.nodeId] });
  const setId = c.data!.setId as string;

  const target = names ? names.length : 1;
  for (let i = 1; i < target; i++) await addVariant({ setId });

  const variantIds = [...page.sceneGraph.getChildIds(setId)];

  if (names) {
    await doc.atomic('seed variant names', () => {
      variantIds.forEach((id, i) =>
        page.sceneGraph.updateNode(id, { name: names[i]! }),
      );
    });
    const identity = establishVariantIdentityFromNames(
      variantIds.map((id, index) => ({ id, name: names[index]! })),
      variantIds[0]!,
    );
    await doc.atomic('seed explicit variant identity', () => {
      page.sceneGraph.updateComponent(setId, 'componentSet', {
        defaultVariantId: variantIds[0]!,
        variantAxes: [...identity.axes],
      });
      for (const variantId of variantIds) {
        page.sceneGraph.updateComponent(variantId, 'componentVariant', {
          coordinates: identity.coordinatesByVariantId[variantId] ?? {},
        });
      }
    });
  }

  const inst = await createInstance({
    componentSetId: setId,
    position: { x: 300, y: 300 },
  });
  return { setId, variantIds, instanceId: inst.data!.instanceId as string };
}

const GRID = [
  'Size=Small, State=Default', // v0 (default)
  'Size=Large, State=Default', // v1
  'Size=Small, State=Hover', // v2
  'Size=Large, State=Hover', // v3
];

describe('ComponentSection — grouped VARIANT axes', () => {
  it('shows two labelled dropdowns and resolves variantId when an axis changes', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const seeded = await seedSet(doc, GRID);

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[seeded.instanceId]}
        component={ComponentSection}
      />,
    );

    const sizeTrigger = await screen.findByRole('combobox', { name: 'Size' });
    const stateTrigger = await screen.findByRole('combobox', { name: 'State' });

    // Active variant is v0 (Small, Default) → the triggers reflect it.
    expect(sizeTrigger.textContent).toContain('Small');
    expect(stateTrigger.textContent).toContain('Default');

    // Change State → Hover. With Size unspecified (default Small), the resolver
    // lands on v2 (Small, Hover).
    await user.click(stateTrigger);
    await user.click(await screen.findByRole('option', { name: 'Hover' }));

    const page = doc.getPages()[0]!;
    await waitFor(() => {
      const inst = page.sceneGraph.getNode(seeded.instanceId)!;
      expect(inst.components.instance!.variantId).toBe(seeded.variantIds[2]);
    });
  });

  it('resizes an untouched instance to the variant an axis change lands on', async () => {
    // The dropdown is the path a designer actually takes, and it switches
    // variants through `setInstanceProperty`, not through the manual variant
    // picker — so the wiring is worth pinning here. Which instances get resized
    // and which keep their size is pinned on the operation itself, both ways,
    // in `setInstanceProperty.test.ts`.
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const seeded = await seedSet(doc, GRID);
    const page = doc.getPages()[0]!;

    // v2 (Small, Hover) drawn larger than the default variant the instance shows.
    await doc.atomic('draw the hover variant larger', () => {
      page.sceneGraph.updateComponent(seeded.variantIds[2]!, 'transform', {
        width: 400,
        height: 200,
      });
    });

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[seeded.instanceId]}
        component={ComponentSection}
      />,
    );

    const stateTrigger = await screen.findByRole('combobox', { name: 'State' });
    await user.click(stateTrigger);
    await user.click(await screen.findByRole('option', { name: 'Hover' }));

    await waitFor(() => {
      const inst = page.sceneGraph.getNode(seeded.instanceId)!;
      expect(inst.components.instance!.variantId).toBe(seeded.variantIds[2]);
      const { width, height } = inst.components.transform;
      expect({ width, height }).toEqual({ width: 400, height: 200 });
    });
  });

  it('falls back to the flat variant selector for an opaque (=-free) set', async () => {
    const rendered = await renderWithDoc(<div />);
    const seeded = await seedSet(rendered.doc, null);

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[seeded.instanceId]}
        component={ComponentSection}
      />,
    );

    // The flat variant selector is present; no per-axis dropdown exists.
    expect(
      await screen.findByRole('combobox', { name: 'Variant' }),
    ).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Size' })).toBeNull();
  });
});
