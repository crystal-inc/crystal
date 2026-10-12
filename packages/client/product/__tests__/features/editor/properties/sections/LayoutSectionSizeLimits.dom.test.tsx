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

/** A top-level frame `a`, optionally auto layout, optionally inside one. */
async function renderFrame({
  autoLayout = true,
  insideAutoLayout = false,
}: { autoLayout?: boolean; insideAutoLayout?: boolean } = {}) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={['a']} component={LayoutSection} />,
    {
      setup: (doc) => {
        const graph = attachLiveTestScene(doc).sceneGraph;
        if (insideAutoLayout)
          graph.addNode({
            ...createTestNode('frame', {
              children: { clipContent: true, flexLayout: baseLayout },
            }),
            id: 'parent',
          });
        graph.addNode(
          {
            ...createTestNode('frame', {
              transform: { x: 0, y: 0, width: 200, height: 100 },
              children: {
                clipContent: true,
                ...(autoLayout ? { flexLayout: baseLayout } : {}),
              },
            }),
            id: 'a',
          },
          insideAutoLayout ? 'parent' : undefined,
        );
      },
    },
  );
  const graph = utils.doc.getPages()[0]!.sceneGraph;
  utils.doc.undo.stopCapturing();
  return {
    ...utils,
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
  it('offers size limits on a top-level auto layout frame, collapsed by default', async () => {
    const { user } = await renderFrame();
    expect(screen.queryByLabelText('Max width')).toBeNull();

    await user.click(limitsToggle()!);

    expect(screen.getByLabelText('Min width')).toBeTruthy();
    expect(screen.getByLabelText('Max width')).toBeTruthy();
    expect(screen.getByLabelText('Min height')).toBeTruthy();
    expect(screen.getByLabelText('Max height')).toBeTruthy();
  });

  it('is not offered on a frame without auto layout', async () => {
    await renderFrame({ autoLayout: false });
    expect(limitsToggle()).toBeNull();
  });

  it('offers the limits once on an auto layout frame that is also a layout child', async () => {
    const { user, readBounds } = await renderFrame({ insideAutoLayout: true });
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

  it('offers the limits on a plain frame inside auto layout', async () => {
    await renderFrame({ autoLayout: false, insideAutoLayout: true });
    expect(limitsToggle()).not.toBeNull();
  });

  it('writes a typed max width to the frame and clamps it, as one undo step', async () => {
    const { user, readBounds, readWidth, doc } = await renderFrame();
    await user.click(limitsToggle()!);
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
