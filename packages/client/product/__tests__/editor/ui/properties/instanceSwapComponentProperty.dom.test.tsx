/**
 * Integration test, the INSTANCE_SWAP component property (CP-E), driven
 * end-to-end through the property panel exactly as a user would:
 *
 *   1. build target components Alpha (X) + Beta (Y) and a source component S
 *      holding a NESTED instance
 *   2. select S → create an instance-swap property ("Icon", default target = X)
 *   3. select the NESTED instance → apply the property to its identity
 *      (bind its `mainComponent`)
 *   4. create TWO instances of S → on instance A, the component picker swaps the
 *      nested instance to Beta (Y); instance B is untouched
 *   5. assert A's nested instance resolves to Y's default variant while B's stays
 *      X's default variant (via `resolveInstanceSwapTarget`: jsdom can't run
 *      render-core)
 *   6. delete the property → the nested instance's `mainComponent` ref + instance
 *      value cascade away (no dangling ref)
 *
 * Assertions read `doc.scene` directly, never callback spies (Trophy, not Pyramid).
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import { act, screen, cleanup, waitFor } from '@testing-library/react';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { ComponentSection } from '@/features/editor/ui/properties/sections/ComponentSection';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTarget, resolveInstanceSwapTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderWithDoc } from '../../../_test-utils';
import {
  PropertyPanelSelectionHarness,
  resolveTestSceneTarget,
} from '../../../_sceneTargetTestUtils';

afterEach(cleanup);

async function makeSet(
  name: string,
): Promise<{ setId: string; variantId: string }> {
  const f = await insertNode({
    parentId: null,
    node: {
      type: 'frame',
      name,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      },
    } as never,
  });
  const c = await createComponent({ nodeIds: [f.data!.nodeId] });
  return {
    setId: c.data!.setId as string,
    variantId: c.data!.variantIds[0] as string,
  };
}

async function seed(doc: WorkspaceDoc) {
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);

  // Two swap TARGET components + one SOURCE component S.
  const alpha = await makeSet('Alpha'); // X
  const beta = await makeSet('Beta'); // Y
  const source = await makeSet('Source'); // S

  // A NESTED instance inside S's variant: an instance of Alpha (X) by default.
  const nested = await insertNode({
    parentId: source.variantId,
    node: {
      type: 'frame',
      name: 'Nested',
      components: {
        transform: { x: 10, y: 10, width: 40, height: 40, rotation: 0 },
        instance: { componentSetId: alpha.setId, variantId: alpha.variantId },
      },
    } as never,
  });
  const nestedId = nested.data!.nodeId as string;

  // Two placed instances of S.
  const ia = await createInstance({
    componentSetId: source.setId,
    position: { x: 300, y: 0 },
  });
  const ib = await createInstance({
    componentSetId: source.setId,
    position: { x: 500, y: 0 },
  });

  return {
    alpha,
    beta,
    sourceSetId: source.setId,
    nestedId,
    iaId: ia.data!.instanceId as string,
    ibId: ib.data!.instanceId as string,
  };
}

const defsOf = (doc: WorkspaceDoc, setId: string) =>
  doc.getPages()[0]!.sceneGraph.getNode(setId)!.components.componentPropertyDefs
    ?.definitions ?? [];

describe('CP-E: instance-swap component property', () => {
  it('offers the components of the page as they are now', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const { beta, sourceSetId } = await seed(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    const libraryId = doc.addPage('Library');
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[sourceSetId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Add to component' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Instance swap property' }),
    );
    const picker = await screen.findByRole('combobox', {
      name: 'Property 1 default',
    });

    // Both happen elsewhere while this component stays selected.
    act(() => graph.updateNode(beta.setId, { name: 'Gamma' }));
    await act(() => makeSet('Delta'));
    // On another page too: drawn there, then given its name.
    const library = doc.getPage(libraryId)!.sceneGraph;
    const icon = createTestNode('frame', {
      componentSet: { defaultVariantId: 'icon-variant', variantAxes: [] },
    });
    icon.id = 'icon-set';
    act(() => void library.addNode(icon, null));
    act(() => library.updateNode(icon.id, { name: 'Icon' }));
    await user.click(picker);
    const offered = async () =>
      (await screen.findAllByRole('option')).map((each) => each.textContent);
    expect(await offered()).toEqual(['Alpha', 'Gamma', 'Delta', 'Icon']);

    await act(async () => void doc.removePage(libraryId));
    expect(await offered()).toEqual(['Alpha', 'Gamma', 'Delta']);
  });

  it('reads the components only when one of them changes', async () => {
    const rendered = await renderWithDoc(<div />);
    const { doc } = rendered;
    const { alpha, sourceSetId } = await seed(doc);
    const page = doc.getPages()[0]!;
    const plain = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        name: 'Plain',
        components: {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        },
      } as never,
    });
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[sourceSetId]}
        component={ComponentSection}
      />,
    );
    await screen.findByRole('button', { name: 'Add to component' });
    const read = vi.spyOn(doc.componentRegistry, 'getAllComponentSets');

    const move = (id: string, x: number) =>
      act(() => page.sceneGraph.updateComponent(id, 'transform', { x }));
    move(plain.data!.nodeId, 40);
    move(alpha.setId, 40);
    expect(read).not.toHaveBeenCalled();

    act(() => page.sceneGraph.updateNode(alpha.setId, { name: 'Omega' }));
    expect(read).toHaveBeenCalled();
  });

  it('author on set → apply to nested instance → swap per instance → delete cascades', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const { alpha, beta, sourceSetId, nestedId, iaId, ibId } = await seed(doc);
    const page = doc.getPages()[0]!;

    // 1. Create the instance-swap property on the SOURCE set (default target = Alpha).
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[sourceSetId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Add to component' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Instance swap property' }),
    );
    const nameField = await screen.findByRole('textbox', {
      name: 'Property 1 name',
    });
    await user.clear(nameField);
    await user.type(nameField, 'Icon{Enter}');
    await user.click(
      await screen.findByRole('combobox', { name: 'Icon default' }),
    );
    await user.click(await screen.findByRole('option', { name: 'Alpha' }));

    await waitFor(() => {
      expect(
        defsOf(doc, sourceSetId).find((d) => d.type === 'instanceSwap'),
      ).toBeTruthy();
    });
    const def = defsOf(doc, sourceSetId).find(
      (d) => d.type === 'instanceSwap',
    )!;
    expect(def).toMatchObject({
      name: 'Icon',
      type: 'instanceSwap',
      defaultValue: alpha.setId,
    });
    const defId = def.id;

    // 2. Apply the swap property to the NESTED instance's identity.
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[nestedId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('combobox', {
        name: 'Apply instance-swap property',
      }),
    );
    await user.click(await screen.findByRole('option', { name: 'Icon' }));

    await waitFor(() => {
      expect(
        page.sceneGraph.getNode(nestedId)!.components.componentPropertyRefs
          ?.mainComponent,
      ).toBe(defId);
    });

    // 3. On instance A, the component picker swaps the nested instance to Beta.
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[iaId]}
        component={ComponentSection}
      />,
    );
    await user.click(await screen.findByRole('combobox', { name: 'Icon' }));
    await user.click(await screen.findByRole('option', { name: 'Beta' }));

    await waitFor(() => {
      expect(
        resolveTestSceneTarget(doc, nodeSceneTarget(iaId)).node.components
          .componentProperties?.values[defId],
      ).toBe(beta.setId);
    });

    // 4. A's nested instance resolves to Beta's default variant; B (untouched)
    //    stays Alpha's default variant.
    const defs = defsOf(doc, sourceSetId);
    const nested = page.sceneGraph.getNode(nestedId)!;
    expect(
      resolveInstanceSwapTarget(
        resolveTestSceneTarget(doc, nodeSceneTarget(iaId)).node,
        nested,
        defs,
        page.sceneGraph,
      ),
    ).toBe(beta.variantId);
    expect(
      resolveInstanceSwapTarget(
        resolveTestSceneTarget(doc, nodeSceneTarget(ibId)).node,
        nested,
        defs,
        page.sceneGraph,
      ),
    ).toBe(alpha.variantId);

    // 5. Delete the property → nested ref + instance value cascade away.
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[sourceSetId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Delete Icon' }),
    );

    await waitFor(() => {
      expect(defsOf(doc, sourceSetId).some((d) => d.id === defId)).toBe(false);
    });
    expect(
      page.sceneGraph.getNode(nestedId)!.components.componentPropertyRefs
        ?.mainComponent,
    ).toBeUndefined();
    expect(
      resolveTestSceneTarget(doc, nodeSceneTarget(iaId)).node.components
        .componentProperties?.values[defId],
    ).toBeUndefined();
  });
});
