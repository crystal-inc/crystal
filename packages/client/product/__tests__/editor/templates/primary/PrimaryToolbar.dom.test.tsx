import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { Toolbar } from '@/features/editor/ui/toolbar';

function selectionBubbles(container: HTMLElement) {
  return container.querySelectorAll('[data-toolbar-selection-bubble]');
}

/** The wrapper that owns a menu's selection surface (trigger + chevron). */
function menuGroup(label: string) {
  return screen.getByRole('button', { name: label }).closest('.relative')
    ?.parentElement;
}

beforeEach(() => {
  useToolStore.setState({
    activeTool: 'move',
    activeSubTools: {
      move: 'move',
      frame: 'frame',
      shapes: 'rect',
      pen: 'pen',
    },
    pendingDrop: null,
  });
});

afterEach(() => cleanup());

describe('PrimaryToolbar', () => {
  it('exposes one named toolbar as the scope for tool controls', () => {
    render(<PrimaryToolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    expect(
      screen.getByRole('button', { name: 'Text' }).closest('[role="toolbar"]'),
    ).toBe(toolbar);
  });

  it('names every icon-only menu so tools are reachable without sighted queries', () => {
    render(<PrimaryToolbar />);

    for (const label of ['Move', 'Frame', 'Shapes', 'Pen']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
      expect(
        screen.getByRole('button', { name: `${label} menu` }),
      ).toBeTruthy();
    }
  });

  it('keeps exactly one selection bubble and moves it to the active tool', async () => {
    const user = userEvent.setup();
    const { container } = render(<PrimaryToolbar />);

    expect(selectionBubbles(container)).toHaveLength(1);
    expect(
      menuGroup('Move')?.querySelector('[data-toolbar-selection-bubble]'),
    ).not.toBeNull();

    const textButton = screen.getByRole('button', { name: 'Text' });
    await user.click(textButton);

    expect(useToolStore.getState().activeTool).toBe('text');
    expect(selectionBubbles(container)).toHaveLength(1);
    expect(
      textButton.querySelector('[data-toolbar-selection-bubble]'),
    ).not.toBeNull();
    expect(
      menuGroup('Move')?.querySelector('[data-toolbar-selection-bubble]'),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Move' }));

    expect(useToolStore.getState().activeTool).toBe('move');
    expect(selectionBubbles(container)).toHaveLength(1);
    expect(
      menuGroup('Move')?.querySelector('[data-toolbar-selection-bubble]'),
    ).not.toBeNull();
  });

  it('picks a sub-tool from a menu and keeps the selection on its group', async () => {
    const user = userEvent.setup();
    const { container } = render(<PrimaryToolbar />);

    await user.click(screen.getByRole('button', { name: 'Move menu' }));
    await user.click(screen.getByRole('menuitemradio', { name: /Hand/ }));
    expect(useToolStore.getState().activeSubTools.move).toBe('hand');

    await user.click(screen.getByRole('button', { name: 'Frame menu' }));
    await user.click(screen.getByRole('menuitemradio', { name: /Section/ }));

    expect(useToolStore.getState().activeTool).toBe('section');
    expect(selectionBubbles(container)).toHaveLength(1);
    expect(
      menuGroup('Frame')?.querySelector('[data-toolbar-selection-bubble]'),
    ).not.toBeNull();
  });

  it('does not claim any native glass surface', () => {
    // The docked-shell toolbar is a plain opaque bar. The AppKit glass seam
    // (`toolbarGlass.ts` + `ToolbarGlassHost`) is still in the tree but no
    // longer wired here — nothing should advertise a role it can't honour.
    const { container } = render(<PrimaryToolbar />);

    expect(
      container.querySelectorAll('[data-native-toolbar-glass]'),
    ).toHaveLength(0);
  });

  it('keeps selection bubbles out of vertical and compact legacy controls', () => {
    const controls = (
      <>
        <Toolbar.Button active title='Standalone tool'>
          <span>Tool</span>
        </Toolbar.Button>
        <Toolbar.Menu active>
          <Toolbar.Menu.Trigger>
            <span>Menu</span>
          </Toolbar.Menu.Trigger>
          <Toolbar.Menu.Items>
            <Toolbar.Button>Item</Toolbar.Button>
          </Toolbar.Menu.Items>
        </Toolbar.Menu>
      </>
    );
    const { container, rerender } = render(
      <Toolbar.Provider orientation='vertical'>{controls}</Toolbar.Provider>,
    );

    expect(selectionBubbles(container)).toHaveLength(0);
    expect(
      screen.getByTitle('Standalone tool').querySelector('[aria-hidden]'),
    ).not.toBeNull();
    expect(container.querySelector('.bg-primary')).not.toBeNull();

    rerender(
      <Toolbar.Provider orientation='horizontal' variant='compact'>
        {controls}
      </Toolbar.Provider>,
    );

    expect(selectionBubbles(container)).toHaveLength(0);
    expect(
      screen.getByTitle('Standalone tool').querySelector('[aria-hidden]'),
    ).toBeNull();
    expect(container.querySelector('.bg-primary')).toBeNull();
  });
});
