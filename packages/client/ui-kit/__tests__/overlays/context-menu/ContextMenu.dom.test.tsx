import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ContextMenu,
  SUBMENU_HOVER_OPEN_DELAY_MS,
} from '../../../src/overlays/context-menu/ContextMenu';

/** Long enough that a submenu which was going to open already has. */
const PAST_HOVER_OPEN_DELAY_MS = SUBMENU_HOVER_OPEN_DELAY_MS * 2;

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

describe('ContextMenu.Item — icon', () => {
  it('keeps icon rows accessible by command name and reachable through typeahead', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ContextMenu>
        <ContextMenu.ButtonTrigger label='Account'>
          Account
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={() => {}}>Appearance</ContextMenu.Item>
          <ContextMenu.Item
            icon={<span>Decorative gear</span>}
            onSelect={onSelect}
          >
            Settings
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>,
    );
    const trigger = screen.getByRole('button', { name: 'Account' });
    trigger.focus();
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('menuitem', { name: 'Appearance' }),
      ),
    );

    await user.keyboard('s');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('menuitem', { name: 'Settings' }),
      ),
    );
    await user.keyboard('{Enter}');

    expect(onSelect).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

describe('ContextMenu.Item — shortcut hint', () => {
  function ShortcutMenuFixture() {
    return (
      <ContextMenu>
        <ContextMenu.ButtonTrigger label='Options'>…</ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={() => {}} shortcut='⌥⌘B'>
            Detach instance
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    );
  }

  it('shows the hint beside the label without disturbing the name', async () => {
    const user = userEvent.setup();
    render(<ShortcutMenuFixture />);
    await user.click(screen.getByRole('button', { name: 'Options' }));

    // The hint is a decorative slot: it is painted…
    const item = await screen.findByRole('menuitem', {
      name: /Detach instance/,
    });
    expect(item.textContent).toContain('⌥⌘B');
    // …but it is not part of what the row is called, so callers (and the
    // typeahead label) keep addressing the command by its own name.
    expect(screen.getByRole('menuitem', { name: 'Detach instance' })).toBe(
      item,
    );
  });

  it('still selects and closes when the row carrying a hint is clicked', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ContextMenu>
        <ContextMenu.ButtonTrigger label='Options'>…</ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={onSelect} shortcut='⌥⌘B'>
            Detach instance
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>,
    );
    await user.click(screen.getByRole('button', { name: 'Options' }));

    await user.click(
      await screen.findByRole('menuitem', { name: 'Detach instance' }),
    );

    expect(onSelect).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull());
  });
});

describe('ContextMenu.SubTrigger — disabled', () => {
  function DisabledSubFixture({ disabled }: { disabled: boolean }) {
    return (
      <ContextMenu>
        <ContextMenu.ButtonTrigger label='Options'>…</ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger disabled={disabled}>
              Reset specific changes
            </ContextMenu.SubTrigger>
            <ContextMenu.SubContent>
              <ContextMenu.Item onSelect={() => {}}>Fill</ContextMenu.Item>
            </ContextMenu.SubContent>
          </ContextMenu.Sub>
        </ContextMenu.Content>
      </ContextMenu>
    );
  }

  const subTrigger = () =>
    screen.getByRole('menuitem', { name: 'Reset specific changes' });

  it('does not open its submenu', async () => {
    // safePolygon would park `pointer-events: none` on <body> if the submenu
    // ever opened; dropping the guard means a regression shows up as an OPEN
    // submenu rather than as a userEvent pointer-events error.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<DisabledSubFixture disabled />);
    await user.click(screen.getByRole('button', { name: 'Options' }));

    await screen.findByRole('menuitem', { name: 'Reset specific changes' });
    expect((subTrigger() as HTMLButtonElement).disabled).toBe(true);

    await user.hover(subTrigger());
    await user.click(subTrigger());

    await new Promise((resolve) =>
      setTimeout(resolve, PAST_HOVER_OPEN_DELAY_MS),
    );
    expect(screen.queryByRole('menuitem', { name: 'Fill' })).toBeNull();
  });

  // `disabled` flips at runtime — the row is greyed until the instance has
  // overrides to reset. That flip is the whole reason the reference is dropped
  // by passing `null` into `useMergeRefs` (a constant-length array) instead of
  // by shortening it, so it is the path that has to be pinned.
  it('starts opening again when it is re-enabled, and stops when re-disabled', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const { rerender } = render(<DisabledSubFixture disabled={false} />);
    await user.click(screen.getByRole('button', { name: 'Options' }));
    await screen.findByRole('menuitem', { name: 'Reset specific changes' });

    // Enabled → disabled: the reference detaches and takes useHover's element
    // listeners with it, so the row that used to open no longer does.
    rerender(<DisabledSubFixture disabled />);
    await user.hover(subTrigger());
    await new Promise((resolve) =>
      setTimeout(resolve, PAST_HOVER_OPEN_DELAY_MS),
    );
    expect(screen.queryByRole('menuitem', { name: 'Fill' })).toBeNull();

    // Disabled → enabled: the reference reattaches and hover opens it again.
    await user.unhover(subTrigger());
    rerender(<DisabledSubFixture disabled={false} />);
    await user.hover(subTrigger());
    expect(await screen.findByRole('menuitem', { name: 'Fill' })).toBeDefined();
  });

  it('is skipped when the panel focuses its first available item', async () => {
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <button type='button'>Instance actions</button>
        </ContextMenu.Trigger>
        <ContextMenu.Content initialFocus='first-item'>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger disabled>
              Reset specific changes
            </ContextMenu.SubTrigger>
            <ContextMenu.SubContent>
              <ContextMenu.Item onSelect={() => {}}>Fill</ContextMenu.Item>
            </ContextMenu.SubContent>
          </ContextMenu.Sub>
          <ContextMenu.Item onSelect={() => {}}>Detach instance</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>,
    );

    const trigger = screen.getByRole('button', { name: 'Instance actions' });
    trigger.focus();
    fireEvent.contextMenu(trigger);

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('menuitem', { name: 'Detach instance' }),
      ),
    );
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

describe('ContextMenu.Content matchTriggerWidth', () => {
  it('is as wide as the button that opened it', async () => {
    const user = userEvent.setup();
    render(
      <ContextMenu>
        <ContextMenu.ButtonTrigger label='Account menu'>Account</ContextMenu.ButtonTrigger>
        <ContextMenu.Content matchTriggerWidth>
          <ContextMenu.Item onSelect={() => {}}>Settings</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>,
    );
    const trigger = screen.getByRole('button', { name: 'Account menu' });
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 224, height: 40 }),
    );
    await user.click(trigger);
    const menu = (await screen.findByRole('menu')) as HTMLElement;
    const surface = menu.closest<HTMLElement>('[data-context-menu-content]') ?? menu;
    expect(surface.style.width).toBe('224px');
  });
});
