/**
 * Integration test — the TEXT (characters) component property (CP-D), driven
 * end-to-end through the property panel exactly as a user would:
 *
 *   1. select the component SET → create a text property ("Label", default "Button")
 *   2. select a TEXT CHILD layer → apply the property to its content (characters)
 *   3. create TWO instances → set instance A's text value to "Submit"
 *   4. assert instance A resolves to "Submit" while instance B stays "Button"
 *      (via `resolveTextOverride` — jsdom can't run render-core)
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
import { nodeSceneTarget, resolveTextOverride } from '@repo/engine/scene';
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

  // A TEXT child inside the variant — the target for the characters property.
  const child = await insertNode({
    parentId: variantId,
    node: {
      type: 'text',
      name: 'Label',
      components: {
        transform: { x: 10, y: 10, width: 60, height: 20, rotation: 0 },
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

describe('CP-D — text (characters) component property', () => {
  it('author on set → apply to text child → override per instance → delete cascades', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const { setId, childId, iaId, ibId } = await seed(doc);
    const page = doc.getPages()[0]!;

    // 1. Create the text property on the SET (name "Label", default "Button").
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
      await screen.findByRole('menuitem', { name: 'Text property' }),
    );
    const nameField = await screen.findByRole('textbox', {
      name: 'Property 1 name',
    });
    await user.clear(nameField);
    await user.type(nameField, 'Label{Enter}');
    await user.type(
      await screen.findByRole('textbox', { name: 'Label default' }),
      'Button{Enter}',
    );

    await waitFor(() => {
      const text = defsOf(doc, setId).find((d) => d.type === 'text');
      expect(text).toBeTruthy();
    });
    const defId = defsOf(doc, setId).find((d) => d.type === 'text')!.id;
    expect(defsOf(doc, setId).find((d) => d.id === defId)).toMatchObject({
      name: 'Label',
      type: 'text',
      defaultValue: 'Button',
    });

    // 2. Apply it to the TEXT CHILD's content (characters).
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[childId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('combobox', { name: 'Apply text property' }),
    );
    await user.click(await screen.findByRole('option', { name: 'Label' }));

    await waitFor(() => {
      expect(
        page.sceneGraph.getNode(childId)!.components.componentPropertyRefs
          ?.characters,
      ).toBe(defId);
    });

    // 3. Override the text on instance A → "Submit" (commit on Enter).
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[iaId]}
        component={ComponentSection}
      />,
    );
    const input = (await screen.findByRole('textbox', {
      name: 'Label',
    })) as HTMLInputElement;
    expect(input.value).toBe('Button'); // shows the def default before override
    await user.clear(input);
    await user.type(input, 'Submit{Enter}');

    await waitFor(() => {
      expect(
        resolveTestSceneTarget(doc, nodeSceneTarget(iaId)).node.components
          .componentProperties?.values[defId],
      ).toBe('Submit');
    });

    // 4. Instance A resolves to "Submit"; instance B (untouched) → the default "Button".
    const defs = defsOf(doc, setId);
    const childNode = page.sceneGraph.getNode(childId)!;
    expect(
      resolveTextOverride(
        resolveTestSceneTarget(doc, nodeSceneTarget(iaId)).node,
        childNode,
        defs,
      ),
    ).toBe('Submit');
    expect(
      resolveTextOverride(
        resolveTestSceneTarget(doc, nodeSceneTarget(ibId)).node,
        childNode,
        defs,
      ),
    ).toBe('Button');

    // 5. Delete the property → child ref + instance value cascade away.
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[setId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Delete Label' }),
    );

    await waitFor(() => {
      expect(defsOf(doc, setId).some((d) => d.id === defId)).toBe(false);
    });
    // No dangling ref on the child, no dangling value on the instance.
    expect(
      page.sceneGraph.getNode(childId)!.components.componentPropertyRefs
        ?.characters,
    ).toBeUndefined();
    expect(
      resolveTestSceneTarget(doc, nodeSceneTarget(iaId)).node.components
        .componentProperties?.values[defId],
    ).toBeUndefined();
  });
});
