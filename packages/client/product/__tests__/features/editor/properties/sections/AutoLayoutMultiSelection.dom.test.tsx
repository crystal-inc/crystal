import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexLayout,
} from '@repo/engine/layout';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../../_test-utils';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { LayoutSection } from '@/features/editor/ui/properties/sections/LayoutSection';
import { AutoLayoutDetails } from '@/features/editor/ui/properties/sections/AutoLayoutSection';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const horizontal: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  direction: 'horizontal',
  distribution: { mode: 'packed', gap: 60 },
  padding: { top: 10, right: 10, bottom: 10, left: 15 },
  sizing: { horizontal: 'fixed', vertical: 'hug' },
  wrap: true,
};

function SizingAndLayoutControls({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  return (
    <>
      <TransformInputs selection={selection} />
      <LayoutSection selection={selection} />
    </>
  );
}

const vertical: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  direction: 'vertical',
  distribution: { mode: 'packed', gap: 10 },
  padding: { top: 20, right: 20, bottom: 20, left: 15 },
  alignment: { horizontal: 'end', vertical: 'end' },
  stacking: 'first-on-top',
  sizing: { horizontal: 'hug', vertical: 'fixed' },
};

afterEach(() => {
  cleanup();
  clearLiveTestScene();
  useActivePageStore.setState({ activePageId: null });
  useSelectionStore.setState({ selection: createSceneSelection() });
});

describe('Auto Layout Properties multi-selection', () => {
  it('renders every divergent field as Mixed and edits one physical edge atomically', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['horizontal', 'vertical']}
        component={SizingAndLayoutControls}
      />,
      {
        userEventOptions: { delay: null },
        setup: (workspace) => {
          const graph = attachLiveTestScene(workspace).sceneGraph;
          graph.addNode({
            ...createTestNode('frame', {
              transform: {
                x: 0,
                y: 0,
                width: 300,
                height: 100,
                rotation: 0,
              },
              children: {
                clipContent: true,
                flexLayout: horizontal,
              },
            }),
            id: 'horizontal',
          });
          graph.addNode({
            ...createTestNode('frame', {
              transform: {
                x: 400,
                y: 0,
                width: 100,
                height: 300,
                rotation: 0,
              },
              children: {
                clipContent: true,
                flexLayout: vertical,
              },
            }),
            id: 'vertical',
          });
        },
      },
    );
    const graph = doc.getPages()[0]!.sceneGraph;
    doc.undo.stopCapturing();
    const undoBefore = doc.undo.undoStackLength;

    expect(
      screen
        .getByRole('button', { name: 'Horizontal layout' })
        .getAttribute('aria-pressed'),
    ).toBe('false');
    expect(
      screen
        .getByRole('button', { name: 'Vertical layout' })
        .getAttribute('aria-pressed'),
    ).toBe('false');
    expect(
      screen.getByRole('combobox', { name: 'Width sizing' }).textContent,
    ).toContain('Mixed');
    expect(
      screen.getByRole('combobox', { name: 'Height sizing' }).textContent,
    ).toContain('Mixed');
    expect((screen.getByLabelText('Gap') as HTMLInputElement).placeholder).toBe(
      'Mixed',
    );
    expect(
      (screen.getByLabelText('Padding left and right') as HTMLInputElement)
        .placeholder,
    ).toBe('Mixed');
    expect(
      (screen.getByLabelText('Padding top and bottom') as HTMLInputElement)
        .placeholder,
    ).toBe('Mixed');
    expect(screen.getByRole('group', { name: 'Mixed alignment' })).toBeTruthy();
    const topLeft = screen.getByRole('button', {
      name: 'Top Left alignment',
    });
    expect(topLeft.getAttribute('aria-pressed')).toBe('false');
    expect((topLeft as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Wrap' })).toBeNull();
    expect(
      screen.queryByRole('button', {
        name: 'Show advanced auto layout options',
      }),
    ).toBeNull();
    expect(
      screen.queryByRole('combobox', { name: 'Canvas stacking' }),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Per-side padding' }));
    expect(screen.queryByLabelText('Padding left and right')).toBeNull();
    expect(screen.queryByLabelText('Padding top and bottom')).toBeNull();
    const sideInputs = screen.getAllByRole<HTMLInputElement>('textbox', {
      name: /^Padding /,
    });
    expect(sideInputs.map((input) => input.getAttribute('aria-label'))).toEqual(
      ['Padding left', 'Padding right', 'Padding top', 'Padding bottom'],
    );
    const [leftColumn, rightColumn, topColumn, bottomColumn] = sideInputs.map(
      (input) => input.closest('[data-tooltip-field]')!.parentElement,
    );
    expect(leftColumn).toBe(rightColumn);
    expect(topColumn).toBe(bottomColumn);
    expect(leftColumn).not.toBe(topColumn);
    expect(
      (screen.getByLabelText('Padding top') as HTMLInputElement).placeholder,
    ).toBe('Mixed');
    expect(
      (screen.getByLabelText('Padding left') as HTMLInputElement).value,
    ).toBe('15');

    const left = screen.getByLabelText('Padding left');
    await user.click(left);
    expect((left as HTMLInputElement).value).toBe('15');
    await user.clear(left);
    expect((left as HTMLInputElement).value).toBe('');
    await user.type(left, '25');
    expect((left as HTMLInputElement).value).toBe('25');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(
        graph.getNode('horizontal')?.components.children?.flexLayout?.padding
          .left,
      ).toBe(25);
      expect(
        graph.getNode('vertical')?.components.children?.flexLayout?.padding
          .left,
      ).toBe(25);
    });
    expect(
      graph.getNode('horizontal')?.components.children?.flexLayout,
    ).toEqual({
      ...horizontal,
      padding: { ...horizontal.padding, left: 25 },
    });
    expect(graph.getNode('vertical')?.components.children?.flexLayout).toEqual({
      ...vertical,
      padding: { ...vertical.padding, left: 25 },
    });
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);

    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(
        graph.getNode('horizontal')?.components.children?.flexLayout?.padding
          .left,
      ).toBe(15);
      expect(
        graph.getNode('vertical')?.components.children?.flexLayout?.padding
          .left,
      ).toBe(15);
    });

    doc.undo.stopCapturing();
    const beforePair = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Combined padding' }));
    const horizontalPair = screen.getByLabelText('Padding left and right');
    expect(screen.queryByLabelText('Padding left')).toBeNull();
    expect(screen.queryByLabelText('Padding right')).toBeNull();
    expect(screen.queryByLabelText('Padding top')).toBeNull();
    expect(screen.queryByLabelText('Padding bottom')).toBeNull();
    await user.type(horizontalPair, '22{Enter}');
    await waitFor(() => {
      expect(
        graph.getNode('horizontal')?.components.children?.flexLayout?.padding,
      ).toEqual({ top: 10, right: 22, bottom: 10, left: 22 });
      expect(
        graph.getNode('vertical')?.components.children?.flexLayout?.padding,
      ).toEqual({ top: 20, right: 22, bottom: 20, left: 22 });
    });
    expect(doc.undo.undoStackLength).toBe(beforePair + 1);
  });

  it('edits physical child sizing consistently across different parent directions', async () => {
    const { doc, user } = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: (workspace) => {
        const graph = attachLiveTestScene(workspace).sceneGraph;
        for (const [id, layout] of [
          ['horizontal-parent', horizontal],
          ['vertical-parent', vertical],
        ] as const) {
          graph.addNode({
            ...createTestNode('frame', {
              children: {
                clipContent: true,
                flexLayout: layout,
              },
            }),
            id,
          });
        }
        graph.addNode(
          {
            ...createTestNode('rect', {
              layoutChild: {
                ...DEFAULT_FLEX_ITEM_LAYOUT,
                sizing: { horizontal: 'fill', vertical: 'fixed' },
                bounds: { horizontal: { min: 20 }, vertical: {} },
              },
            }),
            id: 'horizontal-child',
          },
          'horizontal-parent',
        );
        graph.addNode(
          {
            ...createTestNode('rect', {
              layoutChild: {
                ...DEFAULT_FLEX_ITEM_LAYOUT,
                sizing: { horizontal: 'fill', vertical: 'fixed' },
                bounds: { horizontal: { min: 40 }, vertical: {} },
              },
            }),
            id: 'vertical-child',
          },
          'vertical-parent',
        );
        const page = workspace.getPages()[0]!;
        useActivePageStore.setState({ activePageId: page.id });
        useSelectionStore
          .getState()
          .setSelection([
            nodeSceneTarget('horizontal-child'),
            nodeSceneTarget('vertical-child'),
          ]);
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    doc.undo.stopCapturing();
    const undoBefore = doc.undo.undoStackLength;

    expect(
      screen.getByRole('combobox', { name: 'Width sizing' }).textContent,
    ).toContain('Fill');
    expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
      'Fill',
    );
    // The wrapping horizontal parent makes cross-axis Fill unavailable, which
    // leaves Height with only Fixed and so no sizing chevron at all.
    expect(
      screen.queryByRole('combobox', { name: 'Height sizing' }),
    ).toBeNull();

    await user.click(screen.getByRole('combobox', { name: 'Width sizing' }));
    await user.click(screen.getByRole('option', { name: 'Fixed' }));

    await waitFor(() => {
      expect(
        graph.getNode('horizontal-child')?.components.layoutChild?.sizing
          .horizontal,
      ).toBe('fixed');
      expect(
        graph.getNode('vertical-child')?.components.layoutChild?.sizing
          .horizontal,
      ).toBe('fixed');
    });
    expect(
      graph.getNode('horizontal-child')?.components.layoutChild?.sizing
        .vertical,
    ).toBe('fixed');
    expect(
      graph.getNode('vertical-child')?.components.layoutChild?.sizing.vertical,
    ).toBe('fixed');
    expect(
      graph.getNode('horizontal-child')?.components.layoutChild?.bounds
        .horizontal.min,
    ).toBe(20);
    expect(
      graph.getNode('vertical-child')?.components.layoutChild?.bounds.horizontal
        .min,
    ).toBe(40);
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);

    // Rect children cannot Hug, so the second edit returns both to Fill.
    doc.undo.stopCapturing();
    const beforeFill = doc.undo.undoStackLength;
    await user.click(screen.getByRole('combobox', { name: 'Width sizing' }));
    expect(screen.queryByRole('option', { name: 'Hug' })).toBeNull();
    await user.click(screen.getByRole('option', { name: 'Fill' }));
    await waitFor(() => {
      expect(
        graph.getNode('horizontal-child')?.components.layoutChild?.sizing
          .horizontal,
      ).toBe('fill');
      expect(
        graph.getNode('vertical-child')?.components.layoutChild?.sizing
          .horizontal,
      ).toBe('fill');
    });
    expect(doc.undo.undoStackLength).toBe(beforeFill + 1);

    doc.undo.stopCapturing();
    const beforeMin = doc.undo.undoStackLength;
    const minWidth = screen.getByLabelText('Min width');
    await user.click(minWidth);
    await user.clear(minWidth);
    await user.type(minWidth, '30');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(
        graph.getNode('horizontal-child')?.components.layoutChild?.bounds
          .horizontal.min,
      ).toBe(30);
      expect(
        graph.getNode('vertical-child')?.components.layoutChild?.bounds
          .horizontal.min,
      ).toBe(30);
    });
    expect(doc.undo.undoStackLength).toBe(beforeMin + 1);

    doc.undo.stopCapturing();
    const beforeMax = doc.undo.undoStackLength;
    const maxWidth = screen.getByLabelText('Max width');
    await user.click(maxWidth);
    await user.type(maxWidth, '80');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(
        graph.getNode('horizontal-child')?.components.layoutChild?.bounds
          .horizontal.max,
      ).toBe(80);
      expect(
        graph.getNode('vertical-child')?.components.layoutChild?.bounds
          .horizontal.max,
      ).toBe(80);
    });
    expect(doc.undo.undoStackLength).toBe(beforeMax + 1);
  });

  it.each([true, false])(
    'keeps inherited instance layout disabled while bare instances can receive an outer wrapper (has layout: %s)',
    async (hasLayout) => {
      const { doc, user } = await renderWithDoc(
        <PropertyPanelSelectionHarness
          ids={['instance']}
          component={SizingAndLayoutControls}
        />,
        {
          userEventOptions: { delay: null },
          setup: (workspace) => {
            const graph = attachLiveTestScene(workspace).sceneGraph;
            graph.addNode({
              ...createTestNode('frame', {
                componentSet: { defaultVariantId: 'variant', variantAxes: [] },
              }),
              id: 'set',
            });
            graph.addNode(
              {
                ...createTestNode('frame', {
                  componentVariant: { coordinates: {} },
                  children: {
                    clipContent: false,
                    ...(hasLayout ? { flexLayout: horizontal } : {}),
                  },
                }),
                id: 'variant',
              },
              'set',
            );
            graph.addNode({
              ...createTestNode('frame', {
                instance: { componentSetId: 'set', variantId: 'variant' },
                instanceOverrides: { properties: [] },
              }),
              id: 'instance',
            });
          },
        },
      );
      const graph = doc.getPages()[0]!.sceneGraph;
      const original = JSON.stringify(graph.getNode('variant'));
      const button = await screen.findByRole('button', {
        name: 'Vertical layout',
      });
      expect(button.closest('fieldset[disabled]') !== null).toBe(hasLayout);
      if (hasLayout) {
        const descriptionId = button
          .closest('fieldset')
          ?.getAttribute('aria-describedby');
        expect(document.getElementById(descriptionId ?? '')?.textContent).toBe(
          'Controlled by the main component',
        );
        for (const label of ['Gap', 'Padding left and right'])
          expect(
            screen.getByLabelText(label).closest('fieldset[disabled]'),
          ).toBeNull();
        await user.click(button);
        expect(
          graph.getNode('instance')!.components.instanceOverrides!.properties,
        ).toEqual([]);
      } else {
        await user.click(button);
        await waitFor(() =>
          expect(graph.getNode('instance')!.parentId).not.toBeNull(),
        );
        const wrapper = graph.getNode(graph.getNode('instance')!.parentId!)!;
        expect(wrapper.components.children!.flexLayout!.direction).toBe(
          'vertical',
        );
        expect(wrapper.components.children!.flexLayout!.sizing).toEqual({
          horizontal: 'hug',
          vertical: 'hug',
        });
      }
      expect(JSON.stringify(graph.getNode('variant'))).toBe(original);
    },
  );

  it('hides add/remove when the selection has no common Auto Layout contract', async () => {
    await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['with-layout', 'without-layout']}
        component={SizingAndLayoutControls}
      />,
      {
        setup: (workspace) => {
          const graph = attachLiveTestScene(workspace).sceneGraph;
          graph.addNode({
            ...createTestNode('frame', {
              children: {
                clipContent: true,
                flexLayout: horizontal,
              },
            }),
            id: 'with-layout',
          });
          graph.addNode({
            ...createTestNode('frame'),
            id: 'without-layout',
          });
        },
      },
    );

    expect(
      screen.queryByRole('button', { name: 'Horizontal layout' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'No layout' })).toBeNull();
  });
});

async function renderSpacingPair(
  first: FlexLayout['distribution'],
  second: FlexLayout['distribution'],
  mixedHorizontal = false,
) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness
      ids={['first', 'second']}
      component={AutoLayoutDetails}
    />,
    {
      setup: (workspace) => {
        const graph = attachLiveTestScene(workspace).sceneGraph;
        for (const [id, distribution] of [
          ['first', first],
          ['second', second],
        ] as const) {
          graph.addNode({
            ...createTestNode('frame', {
              children: {
                clipContent: true,
                flexLayout: {
                  ...horizontal,
                  wrap: false,
                  distribution,
                  alignment: {
                    horizontal:
                      mixedHorizontal && id === 'second' ? 'end' : 'start',
                    vertical: 'start',
                  },
                },
              },
            }),
            id,
          });
        }
      },
    },
  );
  const graph = utils.doc.getPages()[0]!.sceneGraph;
  const readModes = () =>
    ['first', 'second'].map(
      (id) =>
        graph.getNode(id)?.components.children?.flexLayout?.distribution.mode,
    );
  return { ...utils, readModes };
}

describe('Auto Layout multi-selection gap spacing', () => {
  it.each([
    [
      'equal fixed gaps',
      { mode: 'packed', gap: 8 },
      { mode: 'packed', gap: 8 },
    ],
    [
      'mixed fixed gaps',
      { mode: 'packed', gap: 8 },
      { mode: 'packed', gap: 12 },
    ],
    ['mixed gap modes', { mode: 'packed', gap: 8 }, { mode: 'around', gap: 8 }],
  ] as const)(
    'typing Auto into Gap switches every frame to auto spacing (%s)',
    async (scenario, first, second) => {
      const checkMixedAlignment = scenario === 'equal fixed gaps';
      const { user, readModes } = await renderSpacingPair(
        first,
        second,
        checkMixedAlignment,
      );
      if (checkMixedAlignment) {
        const alignment = within(
          screen.getByRole('group', { name: 'Mixed alignment' }),
        );
        expect(
          alignment.queryByRole('button', { name: 'Baseline' }),
        ).toBeNull();
        expect(
          alignment.queryByRole('checkbox', {
            name: 'Text baseline alignment',
          }),
        ).toBeNull();
      }
      const input = screen.getByLabelText('Gap') as HTMLInputElement;

      await user.click(input);
      await waitFor(() => expect(document.activeElement).toBe(input));
      await user.clear(input);
      await user.type(input, 'Auto');
      await user.keyboard('{Enter}');

      await waitFor(() => expect(readModes()).toEqual(['between', 'between']));
    },
  );

  it('shows Auto gap when every frame auto-spaces with different modes', async () => {
    await renderSpacingPair(
      { mode: 'between', gap: 8 },
      { mode: 'around', gap: 12 },
    );

    const gap = screen.getByLabelText('Gap') as HTMLInputElement;
    expect(gap.value).toBe('Auto');
    expect(gap.placeholder).not.toBe('Mixed');
    expect(
      screen.getByRole('combobox', { name: 'Gap mode' }).textContent,
    ).toContain('Auto');
    expect(
      screen.getByRole('combobox', { name: 'Spacing' }).textContent,
    ).toContain('Mixed');
    const grid = screen.getByRole('group', { name: /alignment/i });
    expect(
      Array.from(grid.querySelectorAll('button')).map((button) =>
        button.getAttribute('aria-label'),
      ),
    ).toEqual(['Top alignment', 'Center alignment', 'Bottom alignment']);
  });
});
