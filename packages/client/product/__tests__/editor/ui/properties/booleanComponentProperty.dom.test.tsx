/**
 * Integration test — the BOOLEAN (child-visibility) component property (CP-C),
 * driven end-to-end through the property panel exactly as a user would:
 *
 *   1. select the component SET → create a boolean property ("Show icon", default on)
 *   2. select a CHILD layer → apply the property to its visibility
 *   3. create TWO instances → toggle the property OFF on instance A
 *   4. assert instance A's child is hidden while instance B's stays shown
 *      (via `isChildVisibleInInstance` — jsdom can't run render-core)
 *   5. delete the property → the child ref + instance value cascade away
 *      (no dangling ref)
 *
 * Assertions read `doc.scene` directly, never callback spies (Trophy, not Pyramid).
 */
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { ComponentSection } from '@/features/editor/ui/properties/sections/ComponentSection';
import { isChildVisibleInInstance, nodeSceneTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderWithDoc } from '../../../_test-utils';
import {
  PropertyPanelSelectionHarness,
  resolveTestSceneTarget,
} from '../../../_sceneTargetTestUtils';

afterEach(cleanup);

async function seed(doc: WorkspaceDoc) {
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);

  // A frame → component set (its single variant is the original frame).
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
  const variantId = c.data!.variantIds[0] as string;

  // A child layer inside the variant — the target for the visibility property.
  const child = await insertNode({
    parentId: variantId,
    node: {
      type: 'rect',
      name: 'Icon',
      components: {
        transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
      },
    } as never,
  });
  const childId = child.data!.nodeId as string;

  // Two instances of the same set.
  const ia = await createInstance({
    componentSetId: setId,
    position: { x: 300, y: 0 },
  });
  const ib = await createInstance({
    componentSetId: setId,
    position: { x: 500, y: 0 },
  });

  return {
    setId,
    childId,
    iaId: ia.data!.instanceId as string,
    ibId: ib.data!.instanceId as string,
  };
}

const defsOf = (doc: WorkspaceDoc, setId: string) =>
  doc.getPages()[0]!.sceneGraph.getNode(setId)!.components.componentPropertyDefs
    ?.definitions ?? [];

describe('CP-C — boolean (child-visibility) component property', () => {
  it('author on set → apply to child → toggle per instance → delete cascades', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const { setId, childId, iaId, ibId } = await seed(doc);
    const page = doc.getPages()[0]!;

    // 1. Create the boolean property on the SET.
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[setId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Add to component' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Boolean property' }),
    );
    const nameField = await screen.findByRole('textbox', {
      name: 'Property 1 name',
    });
    await user.clear(nameField);
    await user.type(nameField, 'Show icon{Enter}');

    await waitFor(() => {
      const bool = defsOf(doc, setId).find((d) => d.type === 'boolean');
      expect(bool).toBeTruthy();
    });
    const defId = defsOf(doc, setId).find((d) => d.type === 'boolean')!.id;
    expect(defsOf(doc, setId).find((d) => d.id === defId)).toMatchObject({
      name: 'Show icon',
      type: 'boolean',
      defaultValue: true,
    });

    // 2. Apply it to the CHILD's visibility.
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[childId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('combobox', { name: 'Apply boolean property' }),
    );
    await user.click(await screen.findByRole('option', { name: 'Show icon' }));

    await waitFor(() => {
      expect(
        page.sceneGraph.getNode(childId)!.components.componentPropertyRefs
          ?.visible,
      ).toBe(defId);
    });

    // 3. Toggle the property OFF on instance A.
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[iaId]}
        component={ComponentSection}
      />,
    );
    const toggle = await screen.findByRole('checkbox', { name: 'Show icon' });
    expect((toggle as HTMLInputElement).checked).toBe(true); // default on
    await user.click(toggle);

    await waitFor(() => {
      expect(
        resolveTestSceneTarget(doc, nodeSceneTarget(iaId)).node.components
          .componentProperties?.values[defId],
      ).toBe(false);
    });

    // 4. Instance A's child is hidden; instance B (untouched) stays shown.
    const defs = defsOf(doc, setId);
    const childNode = page.sceneGraph.getNode(childId)!;
    expect(
      isChildVisibleInInstance(
        childNode,
        resolveTestSceneTarget(doc, nodeSceneTarget(iaId)).node,
        defs,
      ),
    ).toBe(false);
    expect(
      isChildVisibleInInstance(
        childNode,
        resolveTestSceneTarget(doc, nodeSceneTarget(ibId)).node,
        defs,
      ),
    ).toBe(true);

    // 5. Delete the property → child ref + instance value cascade away.
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[setId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Delete Show icon' }),
    );

    await waitFor(() => {
      expect(defsOf(doc, setId).some((d) => d.id === defId)).toBe(false);
    });
    // No dangling ref on the child, no dangling value on the instance.
    expect(
      page.sceneGraph.getNode(childId)!.components.componentPropertyRefs
        ?.visible,
    ).toBeUndefined();
    expect(
      resolveTestSceneTarget(doc, nodeSceneTarget(iaId)).node.components
        .componentProperties?.values[defId],
    ).toBeUndefined();
  });
});
