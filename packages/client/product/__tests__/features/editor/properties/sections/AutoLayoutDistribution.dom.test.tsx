import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import {
  screen,
  waitFor,
  cleanup,
  within,
  fireEvent,
} from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { AutoLayoutDetails } from '@/features/editor/ui/properties/sections/AutoLayoutSection';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { LayoutSection } from '@/features/editor/ui/properties/sections/LayoutSection';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import { LocalScene } from '@repo/engine/scene';
import { TooltipSizeProvider } from '@repo/ui-kit/overlays';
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
    <TooltipSizeProvider size='compact'>
      <PropertyPanelSelectionHarness
        ids={['a']}
        component={sizingControls ? SizingAndLayoutControls : AutoLayoutDetails}
      />
    </TooltipSizeProvider>,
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
  it('pins the width of a hugging row when enabling Wrap so a new child can start a line', async () => {
    const { user, readLayout, doc } = await renderDetails({
      layout: { ...baseLayout, sizing: { horizontal: 'hug', vertical: 'hug' } },
      flowChildren: 2,
      sizingControls: true,
    });
    doc.undo.stopCapturing();
    await user.click(screen.getByRole('button', { name: 'Wrap' }));
    await waitFor(() =>
      expect(readLayout()).toMatchObject({
        wrap: true,
        sizing: { horizontal: 'fixed', vertical: 'hug' },
      }),
    );
    await doc.undo.undoAsync();
    expect(readLayout()).toMatchObject({
      wrap: false,
      sizing: { horizontal: 'hug', vertical: 'hug' },
    });
  });

  it('uses the retained gap when the new flow axis hugs and restores Auto on undo', async () => {
    const { user, readLayout, doc } = await renderDetails({
      layout: {
        ...baseLayout,
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        distribution: { mode: 'between', gap: 24 },
      },
      flowChildren: 2,
      sizingControls: true,
    });
    doc.undo.stopCapturing();
    await user.click(screen.getByRole('button', { name: 'Vertical layout' }));
    await waitFor(() =>
      expect(readLayout()).toMatchObject({
        direction: 'vertical',
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        distribution: { mode: 'packed', gap: 24 },
      }),
    );
    await doc.undo.undoAsync();
    expect(readLayout()).toMatchObject({
      direction: 'horizontal',
      sizing: { horizontal: 'fixed', vertical: 'hug' },
      distribution: { mode: 'between', gap: 24 },
    });
  });

  it('shows the available Spacing options and applies Evenly, Around and Between', async () => {
    const { user, readAlign } = await renderDetails();

    // A numeric gap keeps auto spacing inactive; Between is its default choice.
    const trigger = screen.getByRole('combobox', { name: 'Spacing' });
    expect(trigger.hasAttribute('data-has-leading-icon')).toBe(true);
    expect(trigger.textContent).toContain('Between');

    await user.hover(trigger);
    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(tooltip.textContent).toBe('Spacing');
    expect(tooltip.classList.contains('text-caption')).toBe(true);

    await user.click(trigger);
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Packed' })).toBeNull();
    expect(
      screen.getAllByRole('option').map((option) => option.textContent?.trim()),
    ).toEqual(['Between', 'Around', 'Evenly']);
    await user.click(screen.getByRole('option', { name: 'Evenly' }));

    await waitFor(() => expect(readAlign()).toBe('evenly'));
    expect(trigger.textContent).toContain('Evenly');

    await user.click(screen.getByRole('combobox', { name: 'Spacing' }));
    await user.click(screen.getByRole('option', { name: 'Around' }));
    await waitFor(() => expect(readAlign()).toBe('around'));

    expect(trigger.textContent).toContain('Around');

    await user.click(trigger);
    await user.click(screen.getByRole('option', { name: 'Between' }));
    await waitFor(() => expect(readAlign()).toBe('between'));
  });

  it('retains numeric gap through Auto, then commits signed numeric mode atomically through undo, redo, and reload', async () => {
    const { user, readAlign, readFlex, graph, doc } = await renderDetails();
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;

    await user.click(screen.getByRole('combobox', { name: 'Spacing' }));
    await user.click(screen.getByRole('option', { name: 'Around' }));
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

    await user.click(screen.getByRole('combobox', { name: 'Spacing' }));
    await user.click(screen.getByRole('option', { name: 'Around' }));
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
    await user.click(screen.getByRole('combobox', { name: 'Width sizing' }));
    await user.click(screen.getByRole('option', { name: 'Hug' }));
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

    await user.click(screen.getByRole('combobox', { name: 'Spacing' }));
    await user.click(screen.getByRole('option', { name: 'Evenly' }));

    await waitFor(() => {
      expect(readLayout()?.sizing.horizontal).toBe('hug');
      expect(readFlex()).toMatchObject({
        sizing: { horizontal: 'hug' },
        distribution: { mode: 'evenly', gap: 8 },
      });
    });
  });

  it('keeps the main-axis alignment when a cross-axis choice is made in Auto', async () => {
    const { user, readLayout } = await renderDetails({
      layout: {
        ...baseLayout,
        direction: 'horizontal',
        alignment: { horizontal: 'center', vertical: 'center' },
      },
    });

    await user.click(screen.getByRole('combobox', { name: 'Gap mode' }));
    await user.click(screen.getByRole('option', { name: 'Auto' }));
    await waitFor(() =>
      expect(readLayout()?.distribution.mode).toBe('between'),
    );

    await user.click(screen.getByRole('button', { name: 'Bottom alignment' }));
    await waitFor(() =>
      expect(readLayout()?.alignment).toMatchObject({
        horizontal: 'center',
        vertical: 'end',
      }),
    );

    await user.click(screen.getByRole('combobox', { name: 'Gap mode' }));
    await user.click(screen.getByRole('option', { name: '8' }));
    await waitFor(() => expect(readLayout()?.distribution.mode).toBe('packed'));
    expect(
      screen
        .getByRole('button', { name: 'Bottom Center alignment' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('moves alignment with the arrow keys and respects the Auto gap axis', async () => {
    const { user, readFlex } = await renderDetails();
    const cell = (name: string) =>
      screen.getByRole('button', { name: name + ' alignment' });
    await user.click(cell('Top Left'));
    await user.keyboard('{ArrowRight}{ArrowDown}');
    await waitFor(() =>
      expect(readFlex()?.alignment).toEqual({
        horizontal: 'center',
        vertical: 'center',
      }),
    );
    expect(document.activeElement).toBe(cell('Center Center'));
    await user.keyboard('x');
    await user.click(cell('Center'));
    await user.keyboard('{ArrowLeft}{ArrowDown}{ArrowDown}');
    await waitFor(() =>
      expect(readFlex()?.alignment).toEqual({
        horizontal: 'center',
        vertical: 'end',
      }),
    );
    expect(document.activeElement).toBe(cell('Bottom'));
  });

  it('jumps to edges with WASD, including vertical flows with automatic gaps', async () => {
    const { user, readFlex } = await renderDetails({
      layout: { ...baseLayout, direction: 'vertical' },
    });
    await user.click(
      screen.getByRole('button', { name: 'Top Left alignment' }),
    );
    await user.keyboard('ds');
    await waitFor(() =>
      expect(readFlex()?.alignment).toEqual({
        horizontal: 'end',
        vertical: 'end',
      }),
    );
    await user.keyboard('wa');
    await waitFor(() =>
      expect(readFlex()?.alignment).toEqual({
        horizontal: 'start',
        vertical: 'start',
      }),
    );
    await user.keyboard('x');
    await user.click(screen.getByRole('button', { name: 'Left alignment' }));
    await user.keyboard('sd');
    await waitFor(() =>
      expect(readFlex()?.alignment).toEqual({
        horizontal: 'end',
        vertical: 'start',
      }),
    );
  });

  it('keeps grid keys away from inputs, text editing, compositions and modified shortcuts', async () => {
    const { user, readFlex } = await renderDetails();
    const reachedWindow: string[] = [];
    const modifierKeys = new Set(['Meta', 'Control', 'Alt', 'Shift']);
    const record = (event: KeyboardEvent) => {
      if (modifierKeys.has(event.key)) return;
      reachedWindow.push(
        `${event.metaKey ? 'Meta+' : ''}${event.ctrlKey ? 'Control+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.key.toLowerCase()}:${event.defaultPrevented ? 'taken' : 'free'}`,
      );
    };
    window.addEventListener('keydown', record);
    const topLeft = { horizontal: 'start', vertical: 'start' };
    try {
      // Typing into the Gap field is ordinary input.
      const gap = screen.getByLabelText<HTMLInputElement>('Gap');
      await user.click(gap);
      await user.keyboard('wasd{ArrowRight}{ArrowDown}');
      expect(readFlex()?.alignment).toEqual(topLeft);
      await user.keyboard('{Escape}');

      // A rich-text editor elsewhere on the page owns its keys too.
      const editor = document.createElement('div');
      editor.contentEditable = 'true';
      document.body.append(editor);
      editor.focus();
      await user.keyboard('ds');
      expect(readFlex()?.alignment).toEqual(topLeft);
      editor.remove();

      const cell = screen.getByRole('button', { name: 'Top Left alignment' });
      await user.click(cell);
      reachedWindow.length = 0;

      // Modified keys belong to other shortcuts: they pass through untouched.
      await user.keyboard('{Meta>}d{/Meta}');
      await user.keyboard('{Control>}s{/Control}');
      await user.keyboard('{Alt>}d{/Alt}');
      await user.keyboard('{Shift>}a{/Shift}');
      await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
      expect(readFlex()?.alignment).toEqual(topLeft);
      expect(reachedWindow).toEqual([
        'Meta+d:free',
        'Control+s:free',
        'Alt+d:free',
        'Shift+a:free',
        'Shift+arrowright:free',
      ]);

      // A key that is part of an IME composition is not a grid key.
      reachedWindow.length = 0;
      fireEvent.keyDown(cell, { key: 'd', isComposing: true });
      expect(readFlex()?.alignment).toEqual(topLeft);
      expect(reachedWindow).toEqual(['d:free']);

      // Plain grid keys stay in the grid: the single-letter tools (A, S) and
      // canvas nudges listening on the window never see them.
      reachedWindow.length = 0;
      await user.keyboard('ds{ArrowLeft}wa{ArrowDown}');
      await waitFor(() =>
        expect(readFlex()?.alignment).toEqual({
          horizontal: 'start',
          vertical: 'center',
        }),
      );
      expect(reachedWindow).toEqual([]);
    } finally {
      window.removeEventListener('keydown', record);
    }
  });

  it('keeps the physical grid keys in the grid on a non-Latin keyboard layout', async () => {
    const { user, readFlex } = await renderDetails();
    const reachedWindow: string[] = [];
    const record = (event: KeyboardEvent) => reachedWindow.push(event.code);
    window.addEventListener('keydown', record);
    try {
      const cell = screen.getByRole('button', { name: 'Top Left alignment' });
      await user.click(cell);
      // A Russian layout reports the letters it types; the tool shortcuts
      // still match these physical keys by their code.
      fireEvent.keyDown(cell, { key: 'ы', code: 'KeyS' });
      fireEvent.keyDown(document.activeElement!, { key: 'в', code: 'KeyD' });
      await waitFor(() =>
        expect(readFlex()?.alignment).toEqual({
          horizontal: 'end',
          vertical: 'end',
        }),
      );
      expect(reachedWindow).toEqual([]);
    } finally {
      window.removeEventListener('keydown', record);
    }
  });

  it('toggles Fixed and Auto gap with X while the alignment grid has focus', async () => {
    const { user, readFlex, doc } = await renderDetails({
      layout: { ...baseLayout, direction: 'horizontal' },
    });
    const grid = screen.getByRole('group', { name: 'Alignment' });
    expect(grid.getAttribute('aria-keyshortcuts')).toBe('X');
    const alignment = within(grid);
    expect(
      alignment
        .getByRole('button', { name: 'Top Left alignment' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      alignment.getByRole('button', { name: 'Bottom Right alignment' }),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Row gap')).toBeNull();

    // Focus outside the grid: X is ordinary input, not a shortcut.
    await user.click(screen.getByLabelText('Gap'));
    await user.keyboard('{Escape}');
    await user.keyboard('x');
    expect(readFlex()?.distribution).toEqual({ mode: 'packed', gap: 8 });

    await user.click(
      screen.getByRole('button', { name: 'Top Left alignment' }),
    );
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;

    await user.keyboard('x');
    await waitFor(() =>
      expect(readFlex()?.distribution).toEqual({ mode: 'between', gap: 8 }),
    );
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    // Auto re-renders the grid as rows; focus one of them and toggle back.
    await user.click(screen.getByRole('button', { name: 'Top alignment' }));
    doc.undo.stopCapturing();
    await user.keyboard('x');
    await waitFor(() =>
      expect(readFlex()?.distribution).toEqual({ mode: 'packed', gap: 8 }),
    );

    await user.click(
      screen.getByRole('button', { name: 'Top Left alignment' }),
    );
    await user.keyboard('{Meta>}x{/Meta}');
    await user.keyboard('{Control>}x{/Control}');
    expect(readFlex()?.distribution).toEqual({ mode: 'packed', gap: 8 });
  });

  it('rejects every invalid numeric gap without changing the document or history', async () => {
    const { user, readFlex, doc } = await renderDetails();
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;

    for (const typed of ['NaN', 'Infinity', '1e309']) {
      const input = screen.getByLabelText<HTMLInputElement>('Gap');
      await user.click(input);
      await waitFor(() => expect(document.activeElement, typed).toBe(input));
      await user.clear(input);
      await user.type(input, typed);
      await user.tab();

      expect(document.activeElement, typed).not.toBe(input);
      expect(readFlex(), typed).toEqual(baseLayout);
      expect(doc.undo.undoStackLength, typed).toBe(baseline);
    }
  });

  it('materializes signed gaps at hundredth precision and undoes each input independently', async () => {
    const { user, readFlex, doc } = await renderDetails();
    const cases = [
      ['0.009', 0.01],
      ['0.004', 0],
      ['-0.009', -0.01],
      ['0.005', 0],
      ['-0.005', 0],
      ['0.015', 0.01],
      ['0.025', 0.03],
    ] as const;

    for (const [typed, expected] of cases) {
      doc.undo.stopCapturing();
      const baseline = doc.undo.undoStackLength;
      expect(readFlex()?.distribution, typed).toEqual({
        mode: 'packed',
        gap: 8,
      });
      const input = screen.getByLabelText<HTMLInputElement>('Gap');
      await user.click(input);
      await waitFor(() => expect(document.activeElement, typed).toBe(input));
      await user.clear(input);
      await user.type(input, typed);
      await user.tab();

      await waitFor(() => {
        expect(readFlex()?.distribution, typed).toEqual({
          mode: 'packed',
          gap: expected,
        });
        expect(doc.undo.undoStackLength, typed).toBe(baseline + 1);
      });
      await doc.undo.undoAsync();
      await waitFor(() => expect(readFlex(), typed).toEqual(baseLayout));
      expect(doc.undo.undoStackLength, typed).toBe(baseline);
    }
  });

  it('reserves height for Auto row spacing, then restores the numeric gap on Hug and undo', async () => {
    const { user, doc, readLayout } = await renderDetails({
      layout: {
        ...baseLayout,
        wrap: true,
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        counterAxis: { mode: 'auto', gap: 16 },
      },
      flowChildren: 6,
      sizingControls: true,
    });
    doc.undo.stopCapturing();
    await user.click(screen.getByRole('combobox', { name: 'Row gap mode' }));
    await user.click(screen.getByRole('option', { name: 'Auto' }));
    expect(readLayout()).toMatchObject({
      sizing: { vertical: 'fixed' },
      counterAxis: { mode: 'space-between', gap: 16 },
      distribution: { mode: 'packed', gap: 8 },
    });
    doc.undo.stopCapturing();
    await user.click(screen.getByRole('combobox', { name: 'Height sizing' }));
    await user.click(screen.getByRole('option', { name: 'Hug' }));
    expect(readLayout()).toMatchObject({
      sizing: { vertical: 'hug' },
      counterAxis: { mode: 'auto', gap: 16 },
    });
    await doc.undo.undoAsync();
    expect(readLayout()).toMatchObject({
      sizing: { vertical: 'fixed' },
      counterAxis: { mode: 'space-between', gap: 16 },
    });
    await doc.undo.undoAsync();
    expect(readLayout()).toMatchObject({
      sizing: { vertical: 'hug' },
      counterAxis: { mode: 'auto', gap: 16 },
    });
  });

  it('shows the wrap row gap under Gap and edits it as one undo step', async () => {
    const { user, doc, readFlex } = await renderDetails({
      layout: { ...baseLayout, direction: 'horizontal', wrap: true },
    });
    const rowGap = screen.getByLabelText<HTMLInputElement>('Row gap');
    // Unset, it follows the column gap.
    expect(rowGap.value).toBe('8');

    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    await user.click(rowGap);
    await user.clear(rowGap);
    await user.type(rowGap, '14');
    await user.tab();

    await waitFor(() => expect(readFlex()?.counterAxis.gap).toBe(14));
    expect(readFlex()?.distribution.gap).toBe(8);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    await doc.undo.undoAsync();
    expect(readFlex()?.counterAxis.gap).toBeUndefined();
  });
});
