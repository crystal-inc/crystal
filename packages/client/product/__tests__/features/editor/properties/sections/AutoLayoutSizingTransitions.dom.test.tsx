import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexItemSizing,
  type FlexLayout,
} from '@repo/engine/layout';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../../_test-utils';
import { LayoutChildInputs } from '@/features/editor/ui/properties/sections/LayoutChildInputs';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';

const hugLayout: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'hug', vertical: 'fixed' },
  distribution: { mode: 'packed', gap: 0 },
  padding: { top: 0, right: 0, bottom: 0, left: 0 },
};

interface ChildPatch {
  readonly verticalSizing?: FlexItemSizing;
  readonly minWidth?: number;
  readonly maxWidth?: number;
}

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

async function renderFixture(
  selectedId: 'parent' | 'child',
  component: typeof LayoutChildInputs | typeof TransformInputs,
  childSizing: 'fixed' | 'fill',
  parentLayout: FlexLayout = hugLayout,
  childPatch: ChildPatch = {},
  siblingPatch?: ChildPatch,
) {
  const rendered = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={[selectedId]} component={component} />,
    {
      setup: (doc) => {
        const graph = attachLiveTestScene(doc).sceneGraph;
        graph.addNode({
          ...createTestNode('frame', {
            transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
            children: {
              clipContent: true,
              flexLayout: parentLayout,
            },
          }),
          id: 'parent',
        });
        graph.addNode(
          {
            ...createTestNode('rect', {
              transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
              layoutChild: {
                ...DEFAULT_FLEX_ITEM_LAYOUT,
                sizing: {
                  horizontal: childSizing,
                  vertical: childPatch.verticalSizing ?? 'fixed',
                },
                bounds: {
                  horizontal: {
                    ...(childPatch.minWidth === undefined
                      ? {}
                      : { min: childPatch.minWidth }),
                    ...(childPatch.maxWidth === undefined
                      ? {}
                      : { max: childPatch.maxWidth }),
                  },
                  vertical: {},
                },
              },
            }),
            id: 'child',
          },
          'parent',
        );
        if (siblingPatch) {
          graph.addNode(
            {
              ...createTestNode('rect', {
                transform: {
                  x: 100,
                  y: 0,
                  width: 100,
                  height: 20,
                  rotation: 0,
                },
                layoutChild: {
                  ...DEFAULT_FLEX_ITEM_LAYOUT,
                  sizing: {
                    horizontal: 'fixed',
                    vertical: siblingPatch.verticalSizing ?? 'fixed',
                  },
                  bounds: {
                    horizontal: {
                      ...(siblingPatch.minWidth === undefined
                        ? {}
                        : { min: siblingPatch.minWidth }),
                      ...(siblingPatch.maxWidth === undefined
                        ? {}
                        : { max: siblingPatch.maxWidth }),
                    },
                    vertical: {},
                  },
                },
              }),
              id: 'sibling',
            },
            'parent',
          );
        }
      },
    },
  );
  const graph = rendered.doc.getPages()[0]!.sceneGraph;
  rendered.doc.undo.stopCapturing();
  return { ...rendered, graph, undoBefore: rendered.doc.undo.undoStackLength };
}

describe('auto-layout sizing transitions', () => {
  it('makes a child Fill edit win over parent Hug and reflows in the same receipt', async () => {
    const { user, graph, doc, undoBefore } = await renderFixture(
      'child',
      LayoutChildInputs,
      'fixed',
    );

    await user.click(
      screen.getByRole('combobox', { name: 'Layout child width sizing' }),
    );
    await user.click(screen.getByRole('option', { name: 'Fill' }));

    await waitFor(() => {
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.horizontal,
      ).toBe('fill');
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .horizontal,
      ).toBe('fixed');
    });
    expect(graph.getNode('child')?.components.transform.width).toBe(200);
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);

    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.horizontal,
      ).toBe('fixed');
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .horizontal,
      ).toBe('hug');
      expect(graph.getNode('child')?.components.transform.width).toBe(100);
    });
    act(() => doc.undo.redo());
    await waitFor(() => {
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.horizontal,
      ).toBe('fill');
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .horizontal,
      ).toBe('fixed');
      expect(graph.getNode('child')?.components.transform.width).toBe(200);
    });
  });

  it('makes a parent Hug edit win by fixing its conflicting Fill child', async () => {
    const fixedParent = {
      ...hugLayout,
      sizing: { ...hugLayout.sizing, horizontal: 'fixed' as const },
    };
    const { user, graph, doc, undoBefore } = await renderFixture(
      'parent',
      TransformInputs,
      'fill',
      fixedParent,
    );

    await user.click(
      screen.getByRole('button', { name: /Width sizing: Fixed/i }),
    );

    await waitFor(() => {
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .horizontal,
      ).toBe('hug');
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.horizontal,
      ).toBe('fixed');
    });
    expect(graph.getNode('child')?.components.transform.width).toBe(100);
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);

    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .horizontal,
      ).toBe('fixed');
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.horizontal,
      ).toBe('fill');
    });
    act(() => doc.undo.redo());
    await waitFor(() => {
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .horizontal,
      ).toBe('hug');
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.horizontal,
      ).toBe('fixed');
    });
  });

  it('typing a Fill child width makes that axis Fixed in one edit', async () => {
    const fixedParent = {
      ...hugLayout,
      sizing: { ...hugLayout.sizing, horizontal: 'fixed' as const },
    };
    const { user, graph, doc, undoBefore } = await renderFixture(
      'child',
      TransformInputs,
      'fill',
      fixedParent,
    );
    const width = screen.getByLabelText('Width') as HTMLInputElement;
    await user.click(width);
    await user.clear(width);
    await user.type(width, '180');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(graph.getNode('child')?.components.transform.width).toBe(180);
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.horizontal,
      ).toBe('fixed');
    });
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);
  });

  it.each([
    ['minimum', 80, { minWidth: 120 }, 120],
    ['maximum', 180, { maxWidth: 140 }, 140],
  ] as const)(
    'clamps a numeric Fill resize to its %s in the same atomic edit',
    async (_bound, requested, limits, expected) => {
      const fixedParent = {
        ...hugLayout,
        sizing: { ...hugLayout.sizing, horizontal: 'fixed' as const },
      };
      const { user, graph, doc, undoBefore } = await renderFixture(
        'child',
        TransformInputs,
        'fill',
        fixedParent,
        limits,
      );
      const width = screen.getByLabelText('Width') as HTMLInputElement;
      await user.click(width);
      await user.clear(width);
      await user.type(width, String(requested));
      await user.keyboard('{Enter}');

      await waitFor(() => {
        expect(graph.getNode('child')?.components.transform.width).toBe(
          expected,
        );
        expect(
          graph.getNode('child')?.components.layoutChild?.sizing.horizontal,
        ).toBe('fixed');
      });
      expect(doc.undo.undoStackLength).toBe(undoBefore + 1);

      act(() => doc.undo.undo());
      await waitFor(() => {
        expect(graph.getNode('child')?.components.transform.width).toBe(100);
        expect(
          graph.getNode('child')?.components.layoutChild?.sizing.horizontal,
        ).toBe('fill');
      });
    },
  );

  it('typing a Hug parent size makes the axis Fixed in both mirrors and undoes atomically', async () => {
    const { user, graph, doc, undoBefore } = await renderFixture(
      'parent',
      TransformInputs,
      'fixed',
    );
    const width = screen.getByLabelText('Width') as HTMLInputElement;
    await user.click(width);
    await user.clear(width);
    await user.type(width, '240');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(graph.getNode('parent')?.components.transform.width).toBe(240);
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .horizontal,
      ).toBe('fixed');
    });
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);

    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(graph.getNode('parent')?.components.transform.width).toBe(200);
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .horizontal,
      ).toBe('hug');
    });
  });

  it('allows one cross-Fill child while a fixed sibling supplies Hug extent', async () => {
    const crossHugParent = {
      ...hugLayout,
      sizing: { horizontal: 'fixed' as const, vertical: 'hug' as const },
    };
    const { user, graph } = await renderFixture(
      'child',
      LayoutChildInputs,
      'fixed',
      crossHugParent,
      { verticalSizing: 'fixed' },
      { verticalSizing: 'fixed' },
    );

    await user.click(
      screen.getByRole('combobox', { name: 'Layout child height sizing' }),
    );
    await user.click(screen.getByRole('option', { name: 'Fill' }));

    await waitFor(() => {
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.vertical,
      ).toBe('fill');
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .vertical,
      ).toBe('hug');
    });
  });

  it('makes the final cross-Fill child fix a conflicting Hug parent axis', async () => {
    const crossHugParent = {
      ...hugLayout,
      sizing: { horizontal: 'fixed' as const, vertical: 'hug' as const },
    };
    const { user, graph, doc, undoBefore } = await renderFixture(
      'child',
      LayoutChildInputs,
      'fixed',
      crossHugParent,
      { verticalSizing: 'fixed' },
      { verticalSizing: 'fill' },
    );

    await user.click(
      screen.getByRole('combobox', { name: 'Layout child height sizing' }),
    );
    await user.click(screen.getByRole('option', { name: 'Fill' }));

    await waitFor(() => {
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.vertical,
      ).toBe('fill');
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .vertical,
      ).toBe('fixed');
    });
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);
    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.vertical,
      ).toBe('fixed');
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .vertical,
      ).toBe('hug');
    });
    act(() => doc.undo.redo());
    await waitFor(() => {
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.vertical,
      ).toBe('fill');
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .vertical,
      ).toBe('fixed');
    });
  });

  it('makes a parent cross-Hug edit fix every conflicting Fill sibling', async () => {
    const fixedParent = {
      ...hugLayout,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
    };
    const { user, graph, doc, undoBefore } = await renderFixture(
      'parent',
      TransformInputs,
      'fixed',
      fixedParent,
      { verticalSizing: 'fill' },
      { verticalSizing: 'fill' },
    );

    await user.click(
      screen.getByRole('button', { name: /Height sizing: Fixed/i }),
    );

    await waitFor(() => {
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .vertical,
      ).toBe('hug');
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.vertical,
      ).toBe('fixed');
      expect(
        graph.getNode('sibling')?.components.layoutChild?.sizing.vertical,
      ).toBe('fixed');
    });
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);
    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .vertical,
      ).toBe('fixed');
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.vertical,
      ).toBe('fill');
      expect(
        graph.getNode('sibling')?.components.layoutChild?.sizing.vertical,
      ).toBe('fill');
    });
    act(() => doc.undo.redo());
    await waitFor(() => {
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .vertical,
      ).toBe('hug');
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.vertical,
      ).toBe('fixed');
      expect(
        graph.getNode('sibling')?.components.layoutChild?.sizing.vertical,
      ).toBe('fixed');
    });
  });
});
