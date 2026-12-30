/**
 * A component may not show itself, directly or through another one: no picker
 * offers it and no operation writes it. A file that already holds such a
 * component can still have it deleted.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { componentLayerId } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import {
  addComponentProperty,
  editComponentProperty,
} from '@/features/editor/core/operations/component-nodes/componentPropertyDefs';
import { setComponentPropertyRef } from '@/features/editor/core/operations/component-nodes/setComponentPropertyRef';
import { setInstanceProperty } from '@/features/editor/core/operations/component-nodes/setInstanceProperty';
import { removeNode } from '@/features/editor/core/operations/removeNode';
import { ComponentSection } from '@/features/editor/ui/properties/sections/ComponentSection';
import { renderWithDoc } from '../../../_test-utils';
import { PropertyPanelSelectionHarness } from '../../../_sceneTargetTestUtils';

afterEach(cleanup);

interface Slot {
  readonly id: string;
  readonly shows: string;
  /** The component it sits in; placed on the page when absent. */
  readonly inside?: string;
  /** Bound to that component's `swap` property. */
  readonly bound?: boolean;
}

/** Components of one variant each, their slots, and a `swap` property by its default. */
async function seed(
  doc: WorkspaceDoc,
  {
    sets,
    slots,
    swapDefaults = {},
    layerIds = true,
  }: {
    sets: readonly string[];
    slots: readonly Slot[];
    swapDefaults?: Readonly<Record<string, string>>;
    layerIds?: boolean;
  },
) {
  const graph = doc.getPages()[0]!.sceneGraph;
  setCurrentDoc(doc);
  attachSceneGraph(graph);
  await doc.atomic('Seed', () => {
    for (const id of sets) {
      const swap = swapDefaults[id];
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: `${id}-v`, variantAxes: [] },
        ...(swap === undefined
          ? {}
          : {
              componentPropertyDefs: {
                definitions: [
                  {
                    id: 'swap',
                    name: 'Swap',
                    type: 'instanceSwap',
                    defaultValue: swap,
                  },
                ],
              },
            }),
      });
      set.id = set.name = id;
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = `${id}-v`;
      graph.addNode(set);
      graph.addNode(variant, id);
    }
    for (const { id, shows, inside, bound } of slots) {
      const instance = createTestNode('frame', {
        instance: { componentSetId: shows, variantId: `${shows}-v` },
        instanceOverrides: { properties: [] },
        ...(inside && layerIds
          ? { componentLayer: { id: componentLayerId(id) } }
          : {}),
        ...(bound ? { componentPropertyRefs: { mainComponent: 'swap' } } : {}),
      });
      instance.id = instance.name = id;
      graph.addNode(instance, inside ? `${inside}-v` : null);
    }
  });
  return graph;
}

/** Card holds Icon, Board holds Card, and Tag holds nothing. */
const NESTED: Parameters<typeof seed>[1] = {
  sets: ['Card', 'Icon', 'Board', 'Tag'],
  slots: [
    { id: 'icon-in-card', shows: 'Icon', inside: 'Card', bound: true },
    { id: 'card-in-board', shows: 'Card', inside: 'Board' },
    { id: 'placed', shows: 'Card' },
  ],
  swapDefaults: { Card: 'Icon' },
};

async function openPicker(selected: string, picker: string) {
  const rendered = await renderWithDoc(<div />);
  const graph = await seed(rendered.doc, NESTED);
  rendered.rerender(
    <PropertyPanelSelectionHarness
      ids={[selected]}
      component={ComponentSection}
    />,
  );
  await rendered.user.click(
    await screen.findByRole('combobox', { name: picker }),
  );
  const options = await screen.findAllByRole('option');
  return { graph, options: options.map((option) => option.textContent) };
}

describe('component pickers', () => {
  it.each([
    // The component itself, and the one that already shows it.
    ['the swap of a layer', 'icon-in-card', 'Swap component'],
    ['the default of a swap property', 'Card', 'Swap default'],
    ['the value of a swap property', 'placed', 'Swap'],
  ])(
    'leave out what would show a component inside itself: %s',
    async (_, selected, picker) => {
      const { options } = await openPicker(selected, picker);
      expect(options).toEqual(['Icon', 'Tag']);
    },
  );

  it('offer every component to an instance placed on the page', async () => {
    const { options } = await openPicker('placed', 'Swap component');
    expect(options).toEqual(['Card', 'Icon', 'Board', 'Tag']);
  });

  it('leave out a swap property whose default would show the component inside itself', async () => {
    const rendered = await renderWithDoc(<div />);
    const graph = await seed(rendered.doc, {
      ...NESTED,
      slots: NESTED.slots.map((slot) => ({ ...slot, bound: false })),
      swapDefaults: { Card: 'Board' },
    });
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={['icon-in-card']}
        component={ComponentSection}
      />,
    );
    await screen.findByRole('combobox', { name: 'Swap component' });
    expect(
      screen.queryByRole('combobox', { name: 'Apply instance-swap property' }),
    ).toBeNull();

    const result = await setComponentPropertyRef({
      nodeId: 'icon-in-card',
      field: 'mainComponent',
      defId: 'swap',
    });
    expect(result.error?.code).toBe('component-cycle');
    expect(
      graph.getNode('icon-in-card')?.components.componentPropertyRefs,
    ).toBeUndefined();
  });
});

describe('swap property operations', () => {
  it('leave out and refuse a component of another page that shows this one', async () => {
    const rendered = await renderWithDoc(<div />);
    const { doc, user } = rendered;
    await seed(doc, NESTED);
    const library = doc.getPage(doc.addPage('Library'))!.sceneGraph;
    await doc.atomic('Seed library', () => {
      for (const id of ['Far board', 'Far tag']) {
        const set = createTestNode('frame', {
          componentSet: { defaultVariantId: `${id}-v`, variantAxes: [] },
        });
        set.id = set.name = id;
        library.addNode(set);
        const variant = createTestNode('frame', {
          componentVariant: { coordinates: {} },
        });
        variant.id = `${id}-v`;
        library.addNode(variant, id);
      }
      const card = createTestNode('frame', {
        instance: { componentSetId: 'Card', variantId: 'Card-v' },
        instanceOverrides: { properties: [] },
      });
      library.addNode(card, 'Far board-v');
    });
    rendered.rerender(
      <PropertyPanelSelectionHarness
        ids={['Card']}
        component={ComponentSection}
      />,
    );
    await user.click(
      await screen.findByRole('combobox', { name: 'Swap default' }),
    );
    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'Icon',
      'Tag',
      'Far tag',
    ]);

    const edit = (defaultValue: string) =>
      editComponentProperty({
        setId: 'Card',
        defId: 'swap',
        patch: { defaultValue },
      });
    expect((await edit('Far board')).error?.code).toBe('component-cycle');
    expect((await edit('Far tag')).ok).toBe(true);
  });

  it.each(['Card', 'Board'])(
    'refuse %s as a default of Card, and change nothing',
    async (target) => {
      const { doc } = await renderWithDoc(<div />);
      const graph = await seed(doc, NESTED);
      const before = graph.getNode('Card')?.components.componentPropertyDefs;
      const added = await addComponentProperty({
        setId: 'Card',
        name: 'Other',
        type: 'instanceSwap',
        defaultValue: target,
      });
      const edited = await editComponentProperty({
        setId: 'Card',
        defId: 'swap',
        patch: { defaultValue: target },
      });
      expect([added.error?.code, edited.error?.code]).toEqual([
        'component-cycle',
        'component-cycle',
      ]);
      expect(graph.getNode('Card')?.components.componentPropertyDefs).toEqual(
        before,
      );
    },
  );

  it.each([
    ['Card', false],
    ['Board', false],
    ['Tag', true],
  ])('answer %s as a value on an instance of Card: %s', async (value, ok) => {
    const { doc } = await renderWithDoc(<div />);
    const graph = await seed(doc, NESTED);
    const result = await setInstanceProperty({
      instanceId: 'placed',
      defId: 'swap',
      value,
    });
    expect(result.ok).toBe(ok);
    expect(
      graph
        .getNode('placed')
        ?.components.instanceOverrides?.properties.map(({ value }) => value),
    ).toEqual(ok ? [{ kind: 'value', value }] : []);
  });
});

describe.each([
  ['with layer ids', true],
  ['without layer ids', false],
])('deleting a component of a file that holds a cycle, %s', (_, layerIds) => {
  it.each<[string, string, Parameters<typeof seed>[1]]>([
    [
      'shown inside itself',
      'Card',
      {
        sets: ['Card'],
        slots: [
          { id: 'card-in-card', shows: 'Card', inside: 'Card' },
          { id: 'placed', shows: 'Card' },
        ],
      },
    ],
    [
      'shown inside itself through another component',
      'Card',
      {
        sets: ['Card', 'Board'],
        slots: [
          { id: 'board-in-card', shows: 'Board', inside: 'Card' },
          { id: 'card-in-board', shows: 'Card', inside: 'Board' },
          { id: 'placed', shows: 'Card' },
          { id: 'placed-board', shows: 'Board' },
        ],
      },
    ],
  ])('deletes one %s, and undo brings it back', async (_, deleted, input) => {
    const { doc } = await renderWithDoc(<div />);
    const graph = await seed(doc, { ...input, layerIds });
    const count = graph.getNodeCount();
    expect(await removeNode({ nodeIds: [deleted] })).toEqual({ ok: true });
    expect(graph.getNode(deleted)).toBeUndefined();
    expect(graph.getNode('placed')).toBeDefined();
    expect(graph.getNode('placed')?.components.instance).toBeUndefined();
    await doc.undo.undoAsync();
    expect(graph.getNode(deleted)).toBeDefined();
    expect(graph.getNodeCount()).toBe(count);
  });
});
