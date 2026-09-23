import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { AutoLayoutDetails } from '@/features/editor/ui/properties/sections/AutoLayoutSection';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import { LocalScene } from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';

import { createTestNode } from '@repo/engine/testing';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';

const baseLayout: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  distribution: { mode: 'packed', gap: 8 },
  padding: { top: 8, right: 8, bottom: 8, left: 8 },
};

async function renderDetails({
  layout = baseLayout,
  flowChildren = 0,
  sizingControls = false,
}: {
  layout?: FlexLayout;
  flowChildren?: number;
  sizingControls?: boolean;
} = {}) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness
      ids={['a']}
      component={sizingControls ? TransformInputs : AutoLayoutDetails}
    />,
    {
      setup: (doc) => {
        const page = doc.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        setCurrentLocalScene(new LocalScene(page.sceneGraph));
        page.sceneGraph.addNode({
          ...createTestNode('frame', {
            children: { clipContent: true, flexLayout: layout },
          }),
          id: 'a',
        });
        for (let index = 0; index < flowChildren; index += 1) {
          page.sceneGraph.addNode(
            {
              ...createTestNode('rect', {
                transform: {
                  x: index * 20,
                  y: 0,
                  width: 10,
                  height: 10,
                  rotation: 0,
                },
              }),
              id: `child-${index}`,
            },
            'a',
          );
        }
      },
    },
  );
  const page = utils.doc.getPages()[0];
  const readAlign = () =>
    page.sceneGraph.getNode('a')?.components.children?.flexLayout?.distribution
      .mode;
  const readLayout = () =>
    page.sceneGraph.getNode('a')?.components.children?.flexLayout;
  const readFlex = () =>
    page.sceneGraph.getNode('a')?.components.children?.flexLayout;
  return { ...utils, readAlign, readLayout, readFlex, graph: page.sceneGraph };
}

afterEach(() => {
  setCurrentLocalScene(null);
  cleanup();
});

describe('AutoLayout distribution control', () => {
  it('offers space-around and space-evenly and writes the picked mode', async () => {
    const { user, readAlign } = await renderDetails();

    // Defaults to "Packed" while the primary axis is a positional mode.
    const trigger = screen.getByRole('combobox', { name: 'Distribution' });
    expect(trigger.textContent).toContain('Packed');

    await user.click(trigger);
    // Both new modes are user-selectable.
    expect(screen.getByRole('option', { name: 'Space around' })).toBeTruthy();
    await user.click(screen.getByRole('option', { name: 'Space evenly' }));

    await waitFor(() => expect(readAlign()).toBe('evenly'));
  });

  it('reflects an active distribution mode on the trigger and can return to packed', async () => {
    const { user, readAlign } = await renderDetails();

    await user.click(screen.getByRole('combobox', { name: 'Distribution' }));
    await user.click(screen.getByRole('option', { name: 'Space around' }));
    await waitFor(() => expect(readAlign()).toBe('around'));

    const trigger = screen.getByRole('combobox', { name: 'Distribution' });
    expect(trigger.textContent).toContain('Space around');

    await user.click(trigger);
    await user.click(screen.getByRole('option', { name: 'Packed' }));
    // Packed maps back to the default positional mode.
    await waitFor(() => expect(readAlign()).toBe('packed'));
  });

  it('retains numeric gap through Auto, then commits signed numeric mode atomically through undo, redo, and reload', async () => {
    const { user, readAlign, readFlex, graph, doc } = await renderDetails();
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;

    await user.click(screen.getByRole('combobox', { name: 'Distribution' }));
    await user.click(screen.getByRole('option', { name: 'Space around' }));
    await waitFor(() =>
      expect(readFlex()?.distribution).toEqual({ mode: 'around', gap: 8 }),
    );
    const autoReload = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, ['a']),
    );
    expect(
      autoReload.getNode('a')?.components.children?.flexLayout?.distribution,
    ).toEqual({ mode: 'around', gap: 8 });

    doc.undo.stopCapturing();
    const input = screen.getByLabelText('Gap') as HTMLInputElement;
    await user.click(input);
    await waitFor(() => expect(document.activeElement).toBe(input));
    await user.clear(input);
    await user.type(input, '-25');
    await user.tab();

    await waitFor(() => {
      expect(readAlign()).toBe('packed');
      expect(readFlex()?.distribution).toEqual({ mode: 'packed', gap: -25 });
    });
    expect(doc.undo.undoStackLength).toBe(baseline + 2);

    await doc.undo.undoAsync();
    expect(readAlign()).toBe('around');
    expect(readFlex()?.distribution).toEqual({ mode: 'around', gap: 8 });

    await doc.undo.redoAsync();
    expect(readAlign()).toBe('packed');
    expect(readFlex()?.distribution).toEqual({ mode: 'packed', gap: -25 });

    const reloaded = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, ['a']),
    );
    expect(
      reloaded.getNode('a')?.components.children?.flexLayout?.distribution,
    ).toEqual({ mode: 'packed', gap: -25 });
  });

  it('canonicalizes Auto and main-axis Hug by last edit, atomically through undo, redo, and reload', async () => {
    const { user, readLayout, readFlex, graph, doc } = await renderDetails({
      layout: {
        ...baseLayout,
        sizing: { ...baseLayout.sizing, horizontal: 'hug' },
      },
      flowChildren: 2,
      sizingControls: true,
    });
    doc.undo.stopCapturing();
    const beforeAuto = doc.undo.undoStackLength;

    await user.click(screen.getByRole('combobox', { name: 'Distribution' }));
    await user.click(screen.getByRole('option', { name: 'Space around' }));
    await waitFor(() => {
      expect(readLayout()?.sizing.horizontal).toBe('fixed');
      expect(readFlex()).toMatchObject({
        sizing: { horizontal: 'fixed' },
        distribution: { mode: 'around', gap: 8 },
      });
    });
    expect(doc.undo.undoStackLength).toBe(beforeAuto + 1);

    await doc.undo.undoAsync();
    expect(readLayout()).toMatchObject({
      sizing: { horizontal: 'hug' },
      distribution: { mode: 'packed', gap: 8 },
    });
    await doc.undo.redoAsync();
    expect(readFlex()).toMatchObject({
      sizing: { horizontal: 'fixed' },
      distribution: { mode: 'around', gap: 8 },
    });

    doc.undo.stopCapturing();
    const beforeHug = doc.undo.undoStackLength;
    await user.click(
      screen.getByRole('button', { name: /Width sizing: Fixed/i }),
    );
    await waitFor(() => {
      expect(readLayout()).toMatchObject({
        sizing: { horizontal: 'hug' },
        distribution: { mode: 'packed', gap: 8 },
      });
      expect(readFlex()).toMatchObject({
        sizing: { horizontal: 'hug' },
        distribution: { mode: 'packed', gap: 8 },
      });
    });
    expect(doc.undo.undoStackLength).toBe(beforeHug + 1);

    await doc.undo.undoAsync();
    expect(readFlex()).toMatchObject({
      sizing: { horizontal: 'fixed' },
      distribution: { mode: 'around', gap: 8 },
    });
    await doc.undo.redoAsync();
    expect(readFlex()).toMatchObject({
      sizing: { horizontal: 'hug' },
      distribution: { mode: 'packed', gap: 8 },
    });

    const reloaded = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, ['a']),
    );
    expect(
      reloaded.getNode('a')?.components.children?.flexLayout,
    ).toMatchObject({
      sizing: { horizontal: 'hug' },
      distribution: { mode: 'packed', gap: 8 },
    });
  });

  it('preserves the empty main-axis Hug exception when Auto is authored', async () => {
    const { user, readLayout, readFlex } = await renderDetails({
      layout: {
        ...baseLayout,
        sizing: { ...baseLayout.sizing, horizontal: 'hug' },
      },
      sizingControls: true,
    });

    await user.click(screen.getByRole('combobox', { name: 'Distribution' }));
    await user.click(screen.getByRole('option', { name: 'Space evenly' }));

    await waitFor(() => {
      expect(readLayout()?.sizing.horizontal).toBe('hug');
      expect(readFlex()).toMatchObject({
        sizing: { horizontal: 'hug' },
        distribution: { mode: 'evenly', gap: 8 },
      });
    });
  });

  it.each(['NaN', 'Infinity', '1e309'])(
    'treats invalid gap %s as a public transactional no-op',
    async (typed) => {
      const { user, readLayout, readFlex, doc } = await renderDetails();
      doc.undo.stopCapturing();
      const baseline = doc.undo.undoStackLength;
      const input = screen.getByLabelText('Gap') as HTMLInputElement;

      await user.click(input);
      await user.clear(input);
      await user.type(input, typed);
      await user.tab();

      await waitFor(() => expect(readLayout()?.distribution.gap).toBe(8));
      expect(readFlex()).toEqual(baseLayout);
      expect(doc.undo.undoStackLength).toBe(baseline);
    },
  );

  it.each([
    ['0.009', 0.01],
    ['0.004', 0],
    ['-0.009', -0.01],
    ['0.005', 0],
    ['-0.005', 0],
    ['0.015', 0.01],
    ['0.025', 0.03],
  ] as const)(
    'materializes typed gap %s at hundredth precision',
    async (typed, expected) => {
      const { user, readFlex } = await renderDetails();
      const input = screen.getByLabelText('Gap') as HTMLInputElement;

      await user.click(input);
      await waitFor(() => expect(document.activeElement).toBe(input));
      await user.clear(input);
      await user.type(input, typed);
      await user.tab();

      await waitFor(() => expect(readFlex()?.distribution.gap).toBe(expected));
    },
  );
});
