import { AutoLayoutCanvasPreviewStore } from '../../../../../../../renderer/src/systems/AutoLayoutCanvasPreviewStore';
import type { SharedEngineContext } from '@repo/renderer';
import { LocalScene } from '@repo/engine/scene';
import { publishCurrentCanvasEngine } from '@/features/editor/core/engine/currentCanvasEngine';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode, createTestComponentIndex } from '@repo/engine/testing';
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
import { LayoutSection } from '@/features/editor/ui/properties/sections/LayoutSection';
import { SizeInputs } from '@/features/editor/ui/properties/sections/SizeInputs';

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
  publishCurrentCanvasEngine(null);
  clearLiveTestScene();
});

async function renderFixture(
  selectedId: 'parent' | 'child',
  component: typeof LayoutSection | typeof SizeInputs,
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
  it('publishes hover/focus previews and clears them on dismissal and unmount without history', async () => {
    const { user, doc, undoBefore, graph, unmount } = await renderFixture(
      'child',
      // The Layout section: the W/H sizing chevrons plus the child limits.
      LayoutSection,
      'fixed',
      hugLayout,
      { maxWidth: 400 },
    );
    const setPreview = vi.fn();
    const clearPreview = vi.fn();
    publishCurrentCanvasEngine({
      id: 'preview',
      beginReset: async () => {},
      endReset: () => {},
      resync: () => {},
      settleApplied: async () => true,
      autoLayoutPreview: { setPreview, clearPreview },
    });
    await user.click(screen.getByRole('combobox', { name: 'Width sizing' }));
    await user.hover(screen.getByRole('option', { name: 'Fill' }));
    expect(setPreview).toHaveBeenLastCalledWith({
      target: { kind: 'node', nodeId: 'child' },
      kind: 'child-sizing',
      axis: 'horizontal',
      value: 'fill',
    });
    expect(graph.getNode('child')?.components.transform.width).toBe(100);
    expect(doc.undo.undoStackLength).toBe(undoBefore);
    await user.keyboard('{Escape}');
    expect(clearPreview).toHaveBeenCalled();
    await user.click(screen.getByRole('combobox', { name: 'Width sizing' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('option', { name: 'Fixed' }),
      ),
    );
    await user.keyboard('{ArrowDown}');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('option', { name: 'Fill' }),
      ),
    );
    expect(setPreview).toHaveBeenLastCalledWith({
      target: { kind: 'node', nodeId: 'child' },
      kind: 'child-sizing',
      axis: 'horizontal',
      value: 'fill',
    });
    await user.keyboard('{Escape}');
    await user.hover(screen.getByLabelText('Toggle size limits'));
    expect(setPreview).toHaveBeenLastCalledWith({
      target: { kind: 'node', nodeId: 'child' },
      kind: 'bounds',
    });
    await user.unhover(screen.getByLabelText('Toggle size limits'));
    await user.click(screen.getByLabelText('Toggle size limits'));
    expect(setPreview).toHaveBeenLastCalledWith({
      target: { kind: 'node', nodeId: 'child' },
      kind: 'bounds',
    });
    await user.hover(screen.getByLabelText('Max width'));
    expect(setPreview).toHaveBeenLastCalledWith({
      target: { kind: 'node', nodeId: 'child' },
      kind: 'bound',
      axis: 'horizontal',
      bound: 'max',
    });
    clearPreview.mockClear();
    unmount();
    expect(clearPreview).toHaveBeenCalled();
  });

  it('matches Fill hover to the committed width, parent conversion and atomic undo/redo', async () => {
    const { user, graph, doc, undoBefore } = await renderFixture(
      'child',
      SizeInputs,
      'fixed',
    );
    const pageId = doc.getPages()[0]!.id;
    const store = new AutoLayoutCanvasPreviewStore({
      state: {
        getGraph: () => graph,
        getActivePageId: () => pageId,
        getComponentIndex: () => createTestComponentIndex(graph, pageId),
        getSelection: () => ({
          targets: new Map([['child', { kind: 'node', nodeId: 'child' }]]),
        }),
      },
      localScene: new LocalScene(graph),
      requestRender: () => {},
    } as unknown as SharedEngineContext);
    publishCurrentCanvasEngine({
      id: 'parity',
      beginReset: async () => {},
      endReset: () => {},
      resync: () => {},
      settleApplied: async () => true,
      autoLayoutPreview: store,
    });
    await user.click(screen.getByRole('combobox', { name: 'Width sizing' }));
    await user.hover(screen.getByRole('option', { name: 'Fill' }));
    const preview = store.resolve()[0]!;
    expect(preview.label).toBe('200');
    expect(preview.points[1].x - preview.points[0].x).toBe(200);
    expect(graph.getNode('child')?.components.transform.width).toBe(100);
    expect(doc.undo.undoStackLength).toBe(undoBefore);
    await user.click(screen.getByRole('option', { name: 'Fill' }));
    await waitFor(() =>
      expect(graph.getNode('child')?.components.transform.width).toBe(
        Number(preview.label),
      ),
    );
    expect(store.resolve()).toEqual([]);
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

  it('previews a legal cross-axis Hug edit with a locked Fill child and matches its commit', async () => {
    const layout: FlexLayout = {
      ...hugLayout,
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
    };
    const { user, graph, doc } = await renderFixture(
      'parent',
      SizeInputs,
      'fixed',
      layout,
      { verticalSizing: 'fill' },
      { verticalSizing: 'fixed' },
    );
    graph.updateComponent('child', 'appearance', { locked: true });
    const pageId = doc.getPages()[0]!.id;
    const store = new AutoLayoutCanvasPreviewStore({
      state: {
        getGraph: () => graph,
        getActivePageId: () => pageId,
        getComponentIndex: () => createTestComponentIndex(graph, pageId),
        getSelection: () => ({
          targets: new Map([['parent', { kind: 'node', nodeId: 'parent' }]]),
        }),
      },
      localScene: new LocalScene(graph),
      requestRender: () => {},
    } as unknown as SharedEngineContext);
    publishCurrentCanvasEngine({
      id: 'cross-hug-parity',
      beginReset: async () => {},
      endReset: () => {},
      resync: () => {},
      settleApplied: async () => true,
      autoLayoutPreview: store,
    });
    await user.click(screen.getByRole('combobox', { name: 'Height sizing' }));
    const hug = screen.getByRole('option', { name: 'Hug' });
    await user.hover(hug);
    const preview = store.resolve()[0];
    expect(preview).toBeDefined();
    const previewHeight = preview!.points[2].y - preview!.points[1].y;
    expect(graph.getNode('parent')?.components.transform.height).toBe(40);
    await user.click(hug);
    await waitFor(() =>
      expect(
        graph.getNode('parent')?.components.children?.flexLayout?.sizing
          .vertical,
      ).toBe('hug'),
    );
    expect(
      graph.getNode('child')?.components.layoutChild?.sizing.vertical,
    ).toBe('fill');
    expect(graph.getNode('parent')?.components.transform.height).toBe(
      previewHeight,
    );
  });

  it('makes a parent Hug edit win by fixing its conflicting Fill child', async () => {
    const fixedParent = {
      ...hugLayout,
      sizing: { ...hugLayout.sizing, horizontal: 'fixed' as const },
    };
    const { user, graph, doc, undoBefore } = await renderFixture(
      'parent',
      SizeInputs,
      'fill',
      fixedParent,
    );

    await user.click(screen.getByRole('combobox', { name: 'Width sizing' }));
    await user.click(screen.getByRole('option', { name: 'Hug' }));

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
      SizeInputs,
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
        SizeInputs,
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
      SizeInputs,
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

  it('keeps Fill and fixes the new main axis when turning a row into a column', async () => {
    const { user, graph, doc } = await renderFixture(
      'parent',
      LayoutSection,
      'fixed',
      { ...hugLayout, sizing: { horizontal: 'fixed', vertical: 'hug' } },
      { verticalSizing: 'fill' },
      { verticalSizing: 'fixed' },
    );
    const layout = () =>
      graph.getNode('parent')!.components.children!.flexLayout!;
    doc.undo.stopCapturing();
    await user.click(screen.getByRole('button', { name: 'Vertical layout' }));
    await waitFor(() =>
      expect(layout()).toMatchObject({
        direction: 'vertical',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
      }),
    );
    expect(
      graph.getNode('child')!.components.layoutChild?.sizing.vertical,
    ).toBe('fill');
    await doc.undo.undoAsync();
    expect(layout()).toMatchObject({
      direction: 'horizontal',
      sizing: { horizontal: 'fixed', vertical: 'hug' },
    });
  });

  it('allows one cross-Fill child while a fixed sibling supplies Hug extent', async () => {
    const crossHugParent = {
      ...hugLayout,
      sizing: { horizontal: 'fixed' as const, vertical: 'hug' as const },
    };
    const { user, graph } = await renderFixture(
      'child',
      SizeInputs,
      'fixed',
      crossHugParent,
      { verticalSizing: 'fixed' },
      { verticalSizing: 'fixed' },
    );

    await user.click(screen.getByRole('combobox', { name: 'Height sizing' }));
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
      SizeInputs,
      'fixed',
      crossHugParent,
      { verticalSizing: 'fixed' },
      { verticalSizing: 'fill' },
    );

    await user.click(screen.getByRole('combobox', { name: 'Height sizing' }));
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
      SizeInputs,
      'fixed',
      fixedParent,
      { verticalSizing: 'fill' },
      { verticalSizing: 'fill' },
    );

    await user.click(screen.getByRole('combobox', { name: 'Height sizing' }));
    await user.click(screen.getByRole('option', { name: 'Hug' }));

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
