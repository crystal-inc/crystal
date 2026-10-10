import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { act, screen, waitFor, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { LayoutSection } from '@/features/editor/ui/properties/sections/LayoutSection';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexItemLayout,
} from '@repo/engine/layout';

import { createTestNode } from '@repo/engine/testing';
import {
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';

const baseLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
  distribution: { mode: 'packed' as const, gap: 8 },
  padding: { top: 8, right: 8, bottom: 8, left: 8 },
};

async function renderChild(
  initial?: Partial<FlexItemLayout['bounds']['horizontal']>,
  { locked = false }: { locked?: boolean } = {},
) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness
      ids={['child']}
      component={LayoutSection}
    />,
    {
      setup: (doc) => {
        const graph = attachLiveTestScene(doc).sceneGraph;
        graph.addNode({
          ...createTestNode('frame', {
            children: {
              clipContent: true,
              flexLayout: baseLayout,
            },
          }),
          id: 'parent',
        });
        graph.addNode(
          {
            ...createTestNode('rect', {
              appearance: { locked },
              transform: {
                x: 0,
                y: 0,
                width: initial?.min ?? 100,
                height: 100,
                rotation: 0,
              },
            }),
            id: 'child',
          },
          'parent',
        );
        if (initial) {
          graph.updateComponent('child', 'layoutChild', {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            bounds: {
              horizontal: { ...initial },
              vertical: {},
            },
          });
        }
      },
    },
  );
  const page = utils.doc.getPages()[0];
  const readChild = () =>
    page.sceneGraph.getNode('child')?.components.layoutChild;
  const readWidth = () =>
    page.sceneGraph.getNode('child')?.components.transform.width;
  return { ...utils, readChild, readWidth };
}

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

describe('Layout section — min/max size limits on a layout child', () => {
  it('reveals the min/max inputs when the size-limit toggle is pressed', async () => {
    const { user } = await renderChild();
    // Collapsed by default (no clamp set).
    expect(screen.queryByLabelText('Max width')).toBeNull();

    await user.click(
      screen.getByRole('button', { name: 'Toggle size limits' }),
    );
    expect(screen.getByLabelText('Max width')).toBeTruthy();
    expect(screen.getByLabelText('Min width')).toBeTruthy();
    expect(screen.getByLabelText('Max height')).toBeTruthy();
    expect(screen.getByLabelText('Min height')).toBeTruthy();
  });

  it('shows the limits once, disabled with the rest of the child when it is locked', async () => {
    const { user } = await renderChild({ max: 200 }, { locked: true });
    const toggles = screen.getAllByRole('button', {
      name: 'Toggle size limits',
    });
    expect(toggles).toHaveLength(1);
    expect(toggles[0]!.closest('fieldset[disabled]')).not.toBeNull();
    const input = screen.getByLabelText('Max width');
    expect(input.closest('fieldset[disabled]')).not.toBeNull();
    // A disabled toggle cannot collapse the limits either.
    await user.click(toggles[0]!);
    expect(screen.getByLabelText('Max width')).toBeTruthy();
  });

  it('writes a typed maxWidth to the child layoutChild', async () => {
    const { user, readChild } = await renderChild();
    await user.click(
      screen.getByRole('button', { name: 'Toggle size limits' }),
    );

    const input = screen.getByLabelText('Max width') as HTMLInputElement;
    await user.click(input);
    await user.type(input, '120');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(readChild()?.bounds.horizontal.max).toBe(120));
  });

  it('clearing the field removes the clamp', async () => {
    // Starts open (a clamp is already set).
    const { user, readChild } = await renderChild({ max: 200 });
    expect(readChild()?.bounds.horizontal.max).toBe(200);

    const input = screen.getByLabelText('Max width') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(readChild()?.bounds.horizontal.max).toBeUndefined(),
    );
  });

  it('makes the last-authored minimum win and records both effects atomically', async () => {
    const { user, readChild, readWidth, doc } = await renderChild({
      max: 100,
    });
    doc.undo.stopCapturing();
    const undoBefore = doc.undo.undoStackLength;

    const input = screen.getByLabelText('Min width') as HTMLInputElement;
    await user.click(input);
    await user.type(input, '150');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(readChild()?.bounds.horizontal).toEqual({ min: 150, max: 150 }),
    );
    expect(readWidth()).toBe(150);
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);

    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(readChild()?.bounds.horizontal.min).toBeUndefined();
      expect(readChild()?.bounds.horizontal.max).toBe(100);
      expect(readWidth()).toBe(100);
    });
    act(() => doc.undo.redo());
    await waitFor(() => {
      expect(readChild()?.bounds.horizontal).toEqual({ min: 150, max: 150 });
      expect(readWidth()).toBe(150);
    });
  });

  it('makes the last-authored maximum win over a larger minimum', async () => {
    const { user, readChild, readWidth, doc } = await renderChild({
      min: 150,
    });
    doc.undo.stopCapturing();
    const undoBefore = doc.undo.undoStackLength;
    const input = screen.getByLabelText('Max width') as HTMLInputElement;
    await user.click(input);
    await user.type(input, '100');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(readChild()?.bounds.horizontal).toEqual({ min: 100, max: 100 }),
    );
    expect(readWidth()).toBe(100);
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);

    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(readChild()?.bounds.horizontal.min).toBe(150);
      expect(readChild()?.bounds.horizontal.max).toBeUndefined();
      expect(readWidth()).toBe(150);
    });
    act(() => doc.undo.redo());
    await waitFor(() => {
      expect(readChild()?.bounds.horizontal).toEqual({ min: 100, max: 100 });
      expect(readWidth()).toBe(100);
    });
  });
});
