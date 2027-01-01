/**
 * Integration test: grouped per-axis VARIANT dropdowns in the property panel's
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
 *  - a component's own section: its variant properties and a selected variant's
 *    values, what "+" adds, and the components an instance swap offers.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { act, screen, cleanup, waitFor } from '@testing-library/react';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { renameComponentNode } from '@/features/editor/core/operations/component-nodes/renameComponentNode';
import { createVariantProperties } from '@/features/editor/core/operations/component-nodes/createVariantProperties';
import { ComponentSection } from '@/features/editor/ui/properties/sections/ComponentSection';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderWithDoc } from '../../../_test-utils';
import { PropertyPanelSelectionHarness } from '../../../_sceneTargetTestUtils';
import { createTestNode } from '@repo/engine/testing';
import { variantAxisId } from '@repo/engine/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

afterEach(cleanup);

/** Build a component set from a single frame + variants (one per `names` entry,
 *  or a single default variant when `names` is null), then establish named
 *  variant properties through the same Product action as the UI. */
async function seedSet(
  doc: WorkspaceDoc,
  names: string[] | null,
  createProperties = true,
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
  const setId = c.data!.setId;

  const target = names ? names.length : 1;
  for (let i = 1; i < target; i++) await addVariant({ setId });

  const variantIds = [...page.sceneGraph.getChildIds(setId)];

  if (names) {
    for (const [index, id] of variantIds.entries()) {
      await renameComponentNode({ nodeId: id, name: names[index]! });
    }
    if (createProperties) {
      expect(
        await createVariantProperties({ pageId: page.id, setId }),
      ).toMatchObject({ ok: true });
    }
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

describe('ComponentSection: grouped VARIANT axes', () => {
  it('shows source name and variant axes for an instance whose component lives on another page', async () => {
    const rendered = await renderWithDoc(<div />);
    const { doc } = rendered;
    const consumerPage = doc.getPages()[0]!;
    const sourcePageId = doc.addPage('Components');
    const sourcePage = doc.getPage(sourcePageId)!;
    const axis = {
      id: variantAxisId('size-axis'),
      name: 'Size',
      values: ['Small', 'Large'],
      defaultValue: 'Small',
    };
    const set = createTestNode('frame', {
      componentSet: {
        defaultVariantId: 'small-variant',
        variantAxes: [axis],
      },
    });
    set.id = 'remote-set';
    set.name = 'Remote Button';
    const small = createTestNode('frame', {
      componentVariant: { coordinates: { [axis.id]: 'Small' } },
    });
    small.id = 'small-variant';
    small.name = 'Small';
    const large = createTestNode('frame', {
      componentVariant: { coordinates: { [axis.id]: 'Large' } },
    });
    large.id = 'large-variant';
    large.name = 'Large';
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: small.id },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'remote-instance';

    await doc.atomic('Create cross-page component', () => {
      sourcePage.sceneGraph.addNode(set);
      sourcePage.sceneGraph.addNode(small, set.id);
      sourcePage.sceneGraph.addNode(large, set.id);
      consumerPage.sceneGraph.addNode(instance);
    });
    setCurrentDoc(doc);
    attachSceneGraph(consumerPage.sceneGraph);

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[instance.id]}
        component={ComponentSection}
      />,
    );

    expect(
      (await screen.findAllByText('Remote Button')).length,
    ).toBeGreaterThan(0);
    const size = await screen.findByRole('combobox', { name: 'Size' });
    expect(size.textContent).toContain('Small');

    const goToComponent = await screen.findByRole('button', {
      name: 'Go to Component',
    });
    await rendered.user.click(goToComponent);
    await waitFor(() =>
      expect(useActivePageStore.getState().activePageId).toBe(sourcePage.id),
    );
    expect([
      ...useSelectionStore.getState().selection.targets.values(),
    ]).toEqual([{ kind: 'node', nodeId: set.id }]);
  });

  it('discovers page-qualified component swap options across the workspace', async () => {
    const rendered = await renderWithDoc(<div />);
    const { doc, user } = rendered;
    const consumer = doc.getPages()[0]!;
    const sourcePageId = doc.addPage('Components');
    const sourcePage = doc.getPage(sourcePageId)!;
    const primary = createTestNode('frame', {
      componentSet: {
        defaultVariantId: 'primary-variant',
        variantAxes: [],
      },
    });
    primary.id = 'primary-set';
    primary.name = 'Primary button';
    const primaryVariant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    primaryVariant.id = 'primary-variant';
    const secondary = createTestNode('frame', {
      componentSet: {
        defaultVariantId: 'secondary-variant',
        variantAxes: [],
      },
    });
    secondary.id = 'secondary-set';
    secondary.name = 'Secondary button';
    const secondaryVariant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    secondaryVariant.id = 'secondary-variant';
    const instance = createTestNode('frame', {
      instance: {
        componentSetId: primary.id,
        variantId: primaryVariant.id,
      },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'remote-instance';
    await doc.atomic('Create cross-page component swap fixture', () => {
      sourcePage.sceneGraph.addNode(primary);
      sourcePage.sceneGraph.addNode(primaryVariant, primary.id);
      sourcePage.sceneGraph.addNode(secondary);
      sourcePage.sceneGraph.addNode(secondaryVariant, secondary.id);
      consumer.sceneGraph.addNode(instance);
    });
    setCurrentDoc(doc);
    attachSceneGraph(consumer.sceneGraph);

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[instance.id]}
        component={ComponentSection}
      />,
    );

    const source = await screen.findByRole('combobox', {
      name: 'Swap component',
    });
    await user.click(source);
    expect(
      await screen.findByRole('option', { name: 'Secondary button' }),
    ).toBeTruthy();
    await user.click(
      await screen.findByRole('option', { name: 'Secondary button' }),
    );

    await waitFor(() => {
      expect(
        consumer.sceneGraph.getNode(instance.id)?.components.instance,
      ).toEqual({
        componentSetId: secondary.id,
        variantId: secondaryVariant.id,
      });
    });
  });

  it('creates stable variant properties from current names once in one undoable action', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const seeded = await seedSet(doc, GRID, false);
    const page = doc.getPages()[0]!;

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[seeded.setId]}
        component={ComponentSection}
      />,
    );

    const baseline = doc.undo.undoStackLength;
    await user.click(
      await screen.findByRole('button', {
        name: 'Create variant properties',
      }),
    );

    await waitFor(() => {
      const set = page.sceneGraph.getNode(seeded.setId)!;
      expect(set.components.componentSet?.variantAxes).toHaveLength(2);
    });

    const set = page.sceneGraph.getNode(seeded.setId)!;
    const axes = set.components.componentSet!.variantAxes;
    const size = axes.find((axis) => axis.name === 'Size')!;
    const state = axes.find((axis) => axis.name === 'State')!;
    expect(size.values).toEqual(['Small', 'Large']);
    expect(state.values).toEqual(['Default', 'Hover']);
    expect(
      page.sceneGraph.getNode(seeded.variantIds[3]!)!.components
        .componentVariant?.coordinates,
    ).toEqual({ [size.id]: 'Large', [state.id]: 'Hover' });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Create variant properties' }),
      ).toBeNull();
    });

    doc.undo.undo();
    expect(
      page.sceneGraph.getNode(seeded.setId)!.components.componentSet
        ?.variantAxes,
    ).toEqual([]);
    for (const variantId of seeded.variantIds) {
      expect(
        page.sceneGraph.getNode(variantId)!.components.componentVariant
          ?.coordinates,
      ).toEqual({});
    }
  });

  it('shows labelled variant axes and resizes an untouched instance when an axis changes', async () => {
    // The dropdown is the path a designer actually takes, and it switches
    // variants through `setInstanceProperty`, not through the manual variant
    // picker, so the wiring is worth pinning here. Which instances get resized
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

    const sizeTrigger = await screen.findByRole('combobox', { name: 'Size' });
    const stateTrigger = await screen.findByRole('combobox', { name: 'State' });
    expect(sizeTrigger.textContent).toContain('Small');
    expect(stateTrigger.textContent).toContain('Default');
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

  it('offers components of other pages as instance swap targets', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const seeded = await seedSet(doc, null);
    const icons = doc.getPage(doc.addPage('Icons'))!;
    const icon = createTestNode('frame', {
      componentSet: { defaultVariantId: 'icon-variant', variantAxes: [] },
    });
    icon.id = 'icon-set';
    icon.name = 'Icon';
    const iconVariant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    iconVariant.id = 'icon-variant';
    await doc.atomic('Draw an icon component on its own page', () => {
      icons.sceneGraph.addNode(icon);
      icons.sceneGraph.addNode(iconVariant, icon.id);
    });

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[seeded.setId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Add to component' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Instance swap property' }),
    );

    await waitFor(() => {
      const set = doc.getPages()[0]!.sceneGraph.getNode(seeded.setId)!;
      expect(set.components.componentPropertyDefs?.definitions).toMatchObject([
        { type: 'instanceSwap', defaultValue: 'icon-set' },
      ]);
    });
  });

  it('gives a variant a new value from its own Component section', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const seeded = await seedSet(doc, ['State=Default', 'State=Hover']);
    const graph = doc.getPages()[0]!.sceneGraph;

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[seeded.variantIds[1]!]}
        component={ComponentSection}
      />,
    );
    const field = await screen.findByRole('textbox', { name: 'State value' });
    await user.clear(field);
    await user.type(field, 'Pressed{Enter}');

    await waitFor(() => {
      expect(
        graph.getNode(seeded.setId)!.components.componentSet!.variantAxes,
      ).toMatchObject([{ name: 'State', values: ['Default', 'Pressed'] }]);
    });
    expect(field).toHaveProperty('value', 'Pressed');
  });

  it('says when instances cannot reach a variant because another has the same values', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const seeded = await seedSet(doc, ['State=Default', 'State=Hover']);

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[seeded.variantIds[1]!]}
        component={ComponentSection}
      />,
    );
    expect(screen.queryByText(/same values/)).toBeNull();
    await user.click(
      await screen.findByRole('combobox', { name: 'State value options' }),
    );
    await user.click(await screen.findByRole('option', { name: 'Default' }));

    expect(await screen.findByText(/same values/)).toBeTruthy();
  });

  it('renames and removes a variant property', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const seeded = await seedSet(doc, GRID);
    const axes = () =>
      doc
        .getPages()[0]!
        .sceneGraph.getNode(seeded.setId)!
        .components.componentSet!.variantAxes.map(({ name }) => name);

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[seeded.setId]}
        component={ComponentSection}
      />,
    );
    const name = await screen.findByRole('textbox', { name: 'State name' });
    await user.clear(name);
    await user.type(name, 'Mode{Enter}');
    await waitFor(() => expect(axes()).toEqual(['Size', 'Mode']));

    await user.click(
      await screen.findByRole('button', { name: 'Delete Size' }),
    );
    await waitFor(() => expect(axes()).toEqual(['Mode']));
  });

  it.each([
    ['Variant property', ['Size', 'State', 'Property 1']],
    ['Boolean property', ['Size', 'State']],
    ['Text property', ['Size', 'State']],
  ])('adds a %s with its name ready to type over', async (kind, axes) => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const seeded = await seedSet(doc, GRID);

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[seeded.setId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Add to component' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: kind }));

    const name = await screen.findByRole<HTMLInputElement>('textbox', {
      name: 'Property 1 name',
    });
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect([name.selectionStart, name.selectionEnd]).toEqual([
      0,
      'Property 1'.length,
    ]);
    expect(
      doc
        .getPages()[0]!
        .sceneGraph.getNode(seeded.setId)!
        .components.componentSet!.variantAxes.map((axis) => axis.name),
    ).toEqual(axes);
  });

  it('takes focus for a new name once, not on every return to the component', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const first = await seedSet(doc, GRID);
    const second = await seedSet(doc, null);
    const show = (id: string) =>
      rendered.rerender(
        <PropertyPanelSelectionHarness
          ids={[id]}
          component={ComponentSection}
        />,
      );
    const name = () =>
      screen.findByRole<HTMLInputElement>('textbox', {
        name: 'Property 1 name',
      });

    show(first.setId);
    await user.click(
      await screen.findByRole('button', { name: 'Add to component' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Boolean property' }),
    );
    const added = await name();
    await waitFor(() => expect(document.activeElement).toBe(added));

    show(second.setId);
    await waitFor(() =>
      expect(screen.queryByRole('textbox', { name: 'Property 1 name' })).toBe(
        null,
      ),
    );
    show(first.setId);

    expect(document.activeElement).not.toBe(await name());
  });

  it('opens a default from its caption, as from the rest of the field', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const seeded = await seedSet(doc, null);

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[seeded.setId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Add to component' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Boolean property' }),
    );
    await user.click(await screen.findByText('Default'));

    expect(await screen.findByRole('option', { name: 'False' })).toBeTruthy();
  });

  it('offers an instance the values its variants have, as they change', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const seeded = await seedSet(doc, ['State=Default', 'State=Hover']);
    const { sceneGraph } = doc.getPages()[0]!;
    const [state] = sceneGraph.getNode(seeded.setId)!.components.componentSet!
      .variantAxes;

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[seeded.instanceId]}
        component={ComponentSection}
      />,
    );
    await screen.findByRole('combobox', { name: 'State' });
    // As a merge of two people's edits can leave them: the variant has a value
    // its property does not list, and no longer the one it does.
    await act(() =>
      doc.atomic('Let the variant and its property come apart', () => {
        sceneGraph.updateComponent(seeded.variantIds[1]!, 'componentVariant', {
          coordinates: { [state!.id]: 'Focus' },
        });
      }),
    );
    await user.click(screen.getByRole('combobox', { name: 'State' }));

    expect(
      (await screen.findAllByRole('option')).map((option) =>
        option.textContent!.trim(),
      ),
    ).toEqual(['Default', 'Focus']);
  });

  it('lists the components of the page itself first as swap targets', async () => {
    const rendered = await renderWithDoc(<div />);
    const { user, doc } = rendered;
    const elsewhere = doc.getPage(doc.addPage('Icons'))!;
    const addSet = async (
      graph: typeof elsewhere.sceneGraph,
      id: string,
      name: string,
    ) => {
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: `${id}-variant`, variantAxes: [] },
      });
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      await doc.atomic('Draw a component', () => {
        graph.addNode({ ...set, id, name });
        graph.addNode({ ...variant, id: `${id}-variant` }, id);
      });
    };
    await addSet(elsewhere.sceneGraph, 'far', 'A far icon');
    const seeded = await seedSet(doc, null);
    await addSet(doc.getPages()[0]!.sceneGraph, 'near', 'Near icon');

    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={[seeded.setId]}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Add to component' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Instance swap property' }),
    );
    await user.click(
      await screen.findByRole('combobox', { name: 'Property 1 default' }),
    );

    expect(
      (await screen.findAllByRole('option')).map((option) =>
        option.textContent!.trim(),
      ),
    ).toEqual(['Near icon', 'A far icon']);
  });
});
