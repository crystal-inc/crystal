import {
  PropertyPanelSelectionHarness,
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { act, screen, waitFor, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { LayoutSection } from '@/features/editor/ui/properties/sections/LayoutSection';
import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import { createTestNode } from '@repo/engine/testing';

const baseLayout: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  distribution: { mode: 'packed', gap: 8 },
  padding: { top: 8, right: 8, bottom: 8, left: 8 },
};

/** One top-level frame, with or without auto layout at mount. */
async function renderFrame({ autoLayout = true } = {}) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={['a']} component={LayoutSection} />,
    {
      setup: (doc) => {
        const graph = attachLiveTestScene(doc).sceneGraph;
        graph.addNode({
          ...createTestNode('frame', {
            transform: { x: 0, y: 0, width: 200, height: 100 },
            children: {
              clipContent: true,
              ...(autoLayout ? { flexLayout: baseLayout } : {}),
            },
          }),
          id: 'a',
        });
      },
    },
  );
  const graph = utils.doc.getPages()[0]!.sceneGraph;
  utils.doc.undo.stopCapturing();
  return {
    ...utils,
    graph,
    readBounds: () => graph.getNode('a')?.components.layoutChild?.bounds,
    readWidth: () => graph.getNode('a')?.components.transform.width,
  };
}

const limitsToggle = () =>
  screen.queryByRole('button', { name: 'Toggle size limits' });

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

describe('Layout section — min/max on an auto layout frame', () => {
  it('exposes one size-limit control as a plain frame becomes an auto-layout child and owner', async () => {
    const { user, graph, readBounds } = await renderFrame({
      autoLayout: false,
    });
    expect(limitsToggle()).toBeNull();

    act(() => {
      graph.addNode({
        ...createTestNode('frame', {
          children: { clipContent: true, flexLayout: baseLayout },
        }),
        id: 'parent',
      });
      graph.moveNode('a', 'parent');
    });
    expect(limitsToggle()).not.toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Auto layout settings' }),
    ).toBeNull();

    act(() =>
      graph.updateComponent('a', 'children', { flexLayout: baseLayout }),
    );
    expect(graph.getNode('a')?.components.children?.flexLayout).toEqual(
      baseLayout,
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Auto layout settings' }),
      ).toBeTruthy(),
    );
    expect(
      screen.getAllByRole('button', { name: 'Toggle size limits' }),
    ).toHaveLength(1);
    await user.click(limitsToggle()!);
    expect(screen.getAllByLabelText('Max width')).toHaveLength(1);
    const input = screen.getByLabelText('Max width');
    await user.click(input);
    await user.type(input, '150{Enter}');
    await waitFor(() => expect(readBounds()?.horizontal.max).toBe(150));
  });

  it('writes a typed max width to the frame and clamps it, as one undo step', async () => {
    const { user, readBounds, readWidth, doc } = await renderFrame();
    expect(screen.queryByLabelText('Max width')).toBeNull();
    await user.click(limitsToggle()!);
    expect(screen.getByLabelText('Min width')).toBeTruthy();
    expect(screen.getByLabelText('Min height')).toBeTruthy();
    expect(screen.getByLabelText('Max height')).toBeTruthy();
    const before = doc.undo.undoStackLength;

    const input = screen.getByLabelText('Max width');
    await user.click(input);
    await user.type(input, '150{Enter}');

    await waitFor(() => expect(readBounds()?.horizontal.max).toBe(150));
    expect(readWidth()).toBe(150);
    expect(doc.undo.undoStackLength).toBe(before + 1);

    act(() => doc.undo.undo());
    await waitFor(() => {
      expect(readBounds()?.horizontal.max).toBeUndefined();
      expect(readWidth()).toBe(200);
    });
  });

  it('stays open while the frame has a limit, and clearing removes it', async () => {
    const { user, readBounds } = await renderFrame();
    await user.click(limitsToggle()!);
    const input = screen.getByLabelText('Min height');
    await user.click(input);
    await user.type(input, '40{Enter}');
    await waitFor(() => expect(readBounds()?.vertical.min).toBe(40));

    // A set limit keeps the fields visible: the toggle cannot hide a value.
    await user.click(limitsToggle()!);
    expect(screen.getByLabelText('Min height')).toBeTruthy();

    await user.clear(screen.getByLabelText('Min height'));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(readBounds()?.vertical.min).toBeUndefined());
  });
});
