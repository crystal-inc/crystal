import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContextMenu } from '../../../src/overlays/context-menu/ContextMenu';

/**
 * These tests exercise the PUBLIC compound API against the Floating-UI-backed
 * implementation. They assert what Floating UI actually does (tree-coordinated
 * open/close, safePolygon hover, portalled panels) rather than the old
 * hand-rolled timings. The root menu is opened with `fireEvent.contextMenu`
 * (right-click); submenus open via hover / keyboard through the public parts.
 */

function MenuFixture({
  onWidth = () => {},
  onTop = () => {},
}: {
  onWidth?: () => void;
  onTop?: () => void;
}) {
  return (
    <ContextMenu>
      <ContextMenu.Trigger>
        <div>right-click me</div>
      </ContextMenu.Trigger>
      <ContextMenu.Content>
        <ContextMenu.Item onSelect={onTop}>Top item</ContextMenu.Item>
        <ContextMenu.Sub>
          <ContextMenu.SubTrigger>Sizing</ContextMenu.SubTrigger>
          <ContextMenu.SubContent>
            <ContextMenu.Item onSelect={onWidth}>Width</ContextMenu.Item>
            <ContextMenu.Item onSelect={() => {}}>Height</ContextMenu.Item>
          </ContextMenu.SubContent>
        </ContextMenu.Sub>
      </ContextMenu.Content>
    </ContextMenu>
  );
}

function openRoot() {
  fireEvent.contextMenu(screen.getByText('right-click me'));
}

describe('ContextMenu — root menu', () => {
  it('right-click opens the root menu and shows its items', () => {
    render(<MenuFixture />);

    // Closed initially.
    expect(screen.queryByText('Top item')).toBeNull();
    expect(screen.queryByText('Sizing')).toBeNull();

    openRoot();

    // Root menu open with its top-level items + the submenu trigger.
    expect(screen.getByText('Top item')).toBeDefined();
    expect(screen.getByText('Sizing')).toBeDefined();
  });

  it('keeps the SubContent closed until the SubTrigger is opened', () => {
    render(<MenuFixture />);
    openRoot();

    // SubTrigger present…
    expect(screen.getByRole('menuitem', { name: 'Sizing' })).toBeDefined();
    // …but its SubContent items are NOT mounted yet.
    expect(screen.queryByText('Width')).toBeNull();
    expect(screen.queryByText('Height')).toBeNull();
  });

  it('can focus its first item for a keyboard-triggered action surface and restores trigger focus', async () => {
    const user = userEvent.setup();
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <button type='button'>Actions</button>
        </ContextMenu.Trigger>
        <ContextMenu.Content initialFocus='first-item'>
          <ContextMenu.Item onSelect={() => {}}>Rename</ContextMenu.Item>
          <ContextMenu.Item onSelect={() => {}}>Move</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>,
    );

    const trigger = screen.getByRole('button', { name: 'Actions' });
    trigger.focus();
    fireEvent.contextMenu(trigger);

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('menuitem', { name: 'Rename' }),
      ),
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('skips a disabled first leaf when focusing the first available item', async () => {
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <button type='button'>Workspace actions</button>
        </ContextMenu.Trigger>
        <ContextMenu.Content initialFocus='first-item'>
          <ContextMenu.Item onSelect={() => {}} disabled>
            Unavailable
          </ContextMenu.Item>
          <ContextMenu.Item onSelect={() => {}}>Rename</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>,
    );

    const trigger = screen.getByRole('button', {
      name: 'Workspace actions',
    });
    trigger.focus();
    fireEvent.contextMenu(trigger);

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('menuitem', { name: 'Rename' }),
      ),
    );
  });

  it('focuses a leading SubTrigger and keeps arrow navigation in compound order', async () => {
    const user = userEvent.setup();
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <button type='button'>Compound actions</button>
        </ContextMenu.Trigger>
        <ContextMenu.Content initialFocus='first-item'>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger>Organize</ContextMenu.SubTrigger>
            <ContextMenu.SubContent>
              <ContextMenu.Item onSelect={() => {}}>Archive</ContextMenu.Item>
            </ContextMenu.SubContent>
          </ContextMenu.Sub>
          <ContextMenu.Item onSelect={() => {}}>Rename</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>,
    );

    const trigger = screen.getByRole('button', {
      name: 'Compound actions',
    });
    trigger.focus();
    fireEvent.contextMenu(trigger);

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('menuitem', { name: 'Organize' }),
      ),
    );
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(
      screen.getByRole('menuitem', { name: 'Rename' }),
    );
  });

  it('preserves trigger focus for a default right-click menu', async () => {
    const user = userEvent.setup();
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <button type='button'>Default context</button>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={() => {}}>Rename</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>,
    );

    const trigger = screen.getByRole('button', { name: 'Default context' });
    trigger.focus();
    fireEvent.contextMenu(trigger);

    await screen.findByRole('menu');
    expect(document.activeElement).toBe(trigger);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(
      screen.getByRole('menuitem', { name: 'Rename' }),
    );
  });
});

describe('ContextMenu — submenu open', () => {
  it('reveals SubContent items when the SubTrigger is hovered', async () => {
    const user = userEvent.setup();
    render(<MenuFixture />);
    openRoot();

    const subTrigger = screen.getByRole('menuitem', { name: 'Sizing' });
    expect(subTrigger).not.toBeNull();

    await user.hover(subTrigger);

    // safePolygon hover (75ms open delay) — assert on eventual appearance.
    await waitFor(() => {
      expect(screen.getByText('Width')).toBeDefined();
      expect(screen.getByText('Height')).toBeDefined();
    });
  });

  it('reveals SubContent items when the SubTrigger is activated by click', async () => {
    const user = userEvent.setup();
    render(<MenuFixture />);
    openRoot();

    const subTrigger = screen.getByRole('menuitem', { name: 'Sizing' });
    await user.click(subTrigger);

    await waitFor(() => {
      expect(screen.getByText('Width')).toBeDefined();
    });
  });

  it('portals SubContent to document.body, outside the SubTrigger subtree', async () => {
    const user = userEvent.setup();
    render(<MenuFixture />);
    openRoot();

    const subTrigger = screen.getByRole('menuitem', { name: 'Sizing' });
    await user.hover(subTrigger);

    await waitFor(() => {
      const subContent = screen.getByText('Width').closest('[role="menu"]') as HTMLElement | null;
      expect(subContent).not.toBeNull();
      // Portalled — it is NOT a descendant of the trigger button.
      expect(subTrigger.contains(subContent)).toBe(false);
    });
  });
});

describe('ContextMenu — selection', () => {
  it('fires onSelect and closes the whole menu when a top-level Item is clicked', async () => {
    const user = userEvent.setup();
    const onTop = vi.fn();
    render(<MenuFixture onTop={onTop} />);
    openRoot();

    await user.click(screen.getByText('Top item'));

    expect(onTop).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByText('Top item')).toBeNull();
      expect(screen.queryByText('Sizing')).toBeNull();
    });
  });

  it('fires onSelect and closes the whole menu when a SubContent Item is clicked', async () => {
    // safePolygon parks `pointer-events: none` on <body> during the hover grace
    // window; jsdom never fires the real pointer movement that clears it, so we
    // open the submenu by CLICK and disable userEvent's pointer-events guard.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onWidth = vi.fn();
    render(<MenuFixture onWidth={onWidth} />);
    openRoot();

    const subTrigger = screen.getByRole('menuitem', { name: 'Sizing' });
    await user.click(subTrigger);

    await screen.findByText('Width');
    const widthItem = screen.getByRole('menuitem', { name: 'Width' });
    await user.click(widthItem);

    expect(onWidth).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByText('Sizing')).toBeNull();
      expect(screen.queryByText('Width')).toBeNull();
    });
  });

  it('does not fire onSelect for a disabled Item', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <div>right-click me</div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={onDelete} destructive disabled>
            Delete
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>,
    );
    openRoot();

    await user.click(screen.getByText('Delete'));
    expect(onDelete).not.toHaveBeenCalled();
  });
});

describe('ContextMenu.ButtonTrigger', () => {
  function ButtonMenuFixture() {
    return (
      <ContextMenu>
        <ContextMenu.ButtonTrigger label='Instance options'>
          …
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={() => {}}>Detach instance</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    );
  }

  it('opens the menu on a left click and says so', async () => {
    const user = userEvent.setup();
    render(<ButtonMenuFixture />);

    const trigger = screen.getByRole('button', { name: 'Instance options' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await user.click(trigger);

    expect(
      await screen.findByRole('menuitem', { name: 'Detach instance' }),
    ).toBeDefined();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('closes again on a second click', async () => {
    const user = userEvent.setup();
    render(<ButtonMenuFixture />);
    const trigger = screen.getByRole('button', { name: 'Instance options' });

    await user.click(trigger);
    // Assert the menu actually opened, so the close assertion below can't pass
    // just because the first click never did anything.
    await screen.findByRole('menuitem', { name: 'Detach instance' });

    await user.click(trigger);

    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('still closes on a press outside the button', async () => {
    const user = userEvent.setup();
    render(<ButtonMenuFixture />);
    const trigger = screen.getByRole('button', { name: 'Instance options' });

    await user.click(trigger);
    await screen.findByRole('menuitem', { name: 'Detach instance' });

    await user.click(document.body);

    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('ContextMenu.ButtonTrigger — keyboard', () => {
  function ButtonMenuPairFixture() {
    return (
      <ContextMenu>
        <ContextMenu.ButtonTrigger label='Instance options'>
          …
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={() => {}}>Reset overrides</ContextMenu.Item>
          <ContextMenu.Item onSelect={() => {}}>Detach instance</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    );
  }

  const firstItem = () => screen.getByRole('menuitem', { name: 'Reset overrides' });
  const lastItem = () => screen.getByRole('menuitem', { name: 'Detach instance' });

  it('opens on Enter with focus on the first item', async () => {
    const user = userEvent.setup();
    render(<ButtonMenuPairFixture />);
    screen.getByRole('button', { name: 'Instance options' }).focus();

    await user.keyboard('{Enter}');

    await waitFor(() => expect(document.activeElement).toBe(firstItem()));
  });

  it('opens on Space with focus on the first item', async () => {
    const user = userEvent.setup();
    render(<ButtonMenuPairFixture />);
    screen.getByRole('button', { name: 'Instance options' }).focus();

    await user.keyboard(' ');

    await waitFor(() => expect(document.activeElement).toBe(firstItem()));
  });

  it('opens on ArrowDown with focus on the first item', async () => {
    const user = userEvent.setup();
    render(<ButtonMenuPairFixture />);
    screen.getByRole('button', { name: 'Instance options' }).focus();

    await user.keyboard('{ArrowDown}');

    await waitFor(() => expect(document.activeElement).toBe(firstItem()));
  });

  it('opens on ArrowUp with focus on the last item', async () => {
    const user = userEvent.setup();
    render(<ButtonMenuPairFixture />);
    screen.getByRole('button', { name: 'Instance options' }).focus();

    await user.keyboard('{ArrowUp}');

    await waitFor(() => expect(document.activeElement).toBe(lastItem()));
  });

  it('keeps focus on the button when opened by mouse, then steps in on ArrowDown', async () => {
    const user = userEvent.setup();
    render(<ButtonMenuPairFixture />);
    const trigger = screen.getByRole('button', { name: 'Instance options' });

    await user.click(trigger);

    await screen.findByRole('menu');
    expect(document.activeElement).toBe(trigger);

    await user.keyboard('{ArrowDown}');

    expect(document.activeElement).toBe(firstItem());
  });

  it('returns focus to the button on Escape', async () => {
    const user = userEvent.setup();
    render(<ButtonMenuPairFixture />);
    const trigger = screen.getByRole('button', { name: 'Instance options' });
    trigger.focus();

    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(firstItem()));

    await user.keyboard('{Escape}');

    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

describe('ContextMenu — dismissal', () => {
  it('Escape closes the menu without reaching a window fallback', async () => {
    const user = userEvent.setup();
    const canvasFallback = vi.fn();
    window.addEventListener('keydown', canvasFallback);
    try {
      render(<MenuFixture />);
      openRoot();
      expect(screen.getByText('Top item')).toBeDefined();

      await user.keyboard('{Escape}');

      await waitFor(() => {
        expect(screen.queryByText('Top item')).toBeNull();
        expect(screen.queryByText('Sizing')).toBeNull();
      });
      expect(canvasFallback).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', canvasFallback);
    }
  });

  // The root level narrows `useDismiss`'s `outsidePress` so a ButtonTrigger
  // press is not treated as an outside press. These two pin the behaviour that
  // narrowing must NOT cost: an ordinary press anywhere else still dismisses,
  // at every level of the compound.
  it('a press outside closes the root menu', async () => {
    const user = userEvent.setup();
    render(<MenuFixture />);
    openRoot();
    expect(screen.getByText('Top item')).toBeDefined();

    await user.click(document.body);

    await waitFor(() => {
      expect(screen.queryByText('Top item')).toBeNull();
      expect(screen.queryByText('Sizing')).toBeNull();
    });
  });

  it('a press outside closes an open submenu together with its parent', async () => {
    // safePolygon parks `pointer-events: none` on <body> during the hover grace
    // window, so open the submenu by CLICK and drop userEvent's guard — same
    // reasoning as the SubContent selection test above.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<MenuFixture />);
    openRoot();
    await user.click(screen.getByRole('menuitem', { name: 'Sizing' }));
    await screen.findByText('Width');

    await user.click(document.body);

    await waitFor(() => {
      expect(screen.queryByText('Width')).toBeNull();
      expect(screen.queryByText('Top item')).toBeNull();
    });
  });
});
