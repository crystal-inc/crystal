import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { act, screen, waitFor, cleanup, within } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { LayoutSection } from '@/features/editor/ui/properties/sections/LayoutSection';
import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import { LocalScene } from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { createTestNode } from '@repo/engine/testing';

const baseLayout: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  distribution: { mode: 'packed', gap: 8 },
  padding: { top: 8, right: 8, bottom: 8, left: 8 },
};

async function renderDetails(
  layout: FlexLayout | null = baseLayout,
  flowChildren = 0,
) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={['a']} component={LayoutSection} />,
    {
      setup: (doc) => {
        const page = doc.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        setCurrentLocalScene(new LocalScene(page.sceneGraph));
        page.sceneGraph.addNode({
          ...createTestNode('frame', {
            children: {
              clipContent: true,
              ...(layout ? { flexLayout: layout } : {}),
            },
          }),
          id: 'a',
        });
        for (let index = 0; index < flowChildren; index += 1)
          page.sceneGraph.addNode(
            {
              ...createTestNode('rect', {
                transform: { x: index * 20, y: 0, width: 10, height: 10 },
              }),
              id: `child-${index}`,
            },
            'a',
          );
      },
    },
  );
  const page = utils.doc.getPages()[0];
  const readLayout = () =>
    page.sceneGraph.getNode('a')?.components.children?.flexLayout;
  utils.doc.undo.stopCapturing();
  return { ...utils, readLayout };
}

afterEach(() => {
  setCurrentLocalScene(null);
  cleanup();
});

const settingsToggle = () =>
  screen.getByRole('button', { name: 'Auto layout settings' });

describe('Auto layout settings', () => {
  it('keeps canvas stacking and inside stroke behind the settings toggle', async () => {
    const { user } = await renderDetails();

    expect(screen.queryByRole('group', { name: 'Canvas stacking' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Inside stroke' })).toBeNull();
    expect(settingsToggle().getAttribute('aria-pressed')).toBe('false');

    await user.click(settingsToggle());

    expect(settingsToggle().getAttribute('aria-pressed')).toBe('true');
    const stacking = screen.getByRole('group', { name: 'Canvas stacking' });
    expect(
      within(stacking)
        .getByRole('button', {
          name: 'Last on top',
          description: 'Later layers cover earlier ones',
        })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    const stroke = screen.getByRole('group', { name: 'Inside stroke' });
    expect(
      within(stroke)
        .getByRole('button', {
          name: 'Included',
          description: 'Inside stroke pushes content in like padding',
        })
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('is absent for a frame without auto layout', async () => {
    await renderDetails(null);
    expect(
      screen.queryByRole('button', { name: 'Auto layout settings' }),
    ).toBeNull();
  });

  it('writes canvas stacking as one undo step', async () => {
    const { user, readLayout, doc } = await renderDetails();
    await user.click(settingsToggle());
    const before = doc.undo.undoStackLength;

    await user.click(screen.getByRole('button', { name: 'First on top' }));

    await waitFor(() => expect(readLayout()?.stacking).toBe('first-on-top'));
    expect(doc.undo.undoStackLength).toBe(before + 1);
    // Paint order only: the flow is otherwise untouched.
    expect(readLayout()?.distribution).toEqual(baseLayout.distribution);
    act(() => doc.undo.undo());
    await waitFor(() => expect(readLayout()?.stacking).toBe('last-on-top'));
  });

  it('writes inside-stroke inclusion as one undo step', async () => {
    const { user, readLayout, doc } = await renderDetails();
    await user.click(settingsToggle());
    const before = doc.undo.undoStackLength;

    await user.click(screen.getByRole('button', { name: 'Excluded' }));

    await waitFor(() =>
      expect(readLayout()?.strokesIncludedInLayout).toBe(false),
    );
    expect(doc.undo.undoStackLength).toBe(before + 1);
    act(() => doc.undo.undo());
    await waitFor(() =>
      expect(readLayout()?.strokesIncludedInLayout).toBe(true),
    );
  });
});

describe('Auto row gap', () => {
  const wrapped: FlexLayout = { ...baseLayout, wrap: true };

  it('is offered only beside a wrapped row gap', async () => {
    await renderDetails();
    expect(screen.queryByRole('combobox', { name: 'Row gap mode' })).toBeNull();
    cleanup();
    await renderDetails(wrapped);
    expect(screen.getByRole('combobox', { name: 'Row gap mode' })).toBeTruthy();
  });

  it('switches the row gap to Auto (space-between) in one undo step', async () => {
    const { user, readLayout, doc } = await renderDetails(wrapped, 3);
    const before = doc.undo.undoStackLength;

    await user.click(screen.getByRole('combobox', { name: 'Row gap mode' }));
    await user.click(screen.getByRole('option', { name: 'Auto' }));

    await waitFor(() =>
      expect(readLayout()?.counterAxis.mode).toBe('space-between'),
    );
    expect(doc.undo.undoStackLength).toBe(before + 1);
    await waitFor(() =>
      expect((screen.getByLabelText('Row gap') as HTMLInputElement).value).toBe(
        'Auto',
      ),
    );
    act(() => doc.undo.undo());
    await waitFor(() => expect(readLayout()?.counterAxis.mode).toBe('auto'));
  });

  it('typing "auto" sets Auto, and typing a number returns to a fixed gap', async () => {
    const { user, readLayout } = await renderDetails(wrapped, 3);
    const rowGap = screen.getByLabelText('Row gap') as HTMLInputElement;

    await user.clear(rowGap);
    await user.type(rowGap, 'auto{Enter}');
    await waitFor(() =>
      expect(readLayout()?.counterAxis.mode).toBe('space-between'),
    );

    await user.clear(rowGap);
    await user.type(rowGap, '14{Enter}');
    await waitFor(() =>
      expect(readLayout()?.counterAxis).toEqual({ mode: 'auto', gap: 14 }),
    );
  });
});
