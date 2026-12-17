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

describe('ContextMenu: root menu', () => {
  it('opens the root on right-click and portals the submenu on hover', async () => {
    const user = userEvent.setup();
    render(<MenuFixture />);

    expect(screen.queryByRole('menu')).toBeNull();
    openRoot();

    const subTrigger = screen.getByRole('menuitem', { name: 'Sizing' });
    expect(screen.getByRole('menuitem', { name: 'Top item' })).toBeInstanceOf(
      HTMLElement,
    );
    expect(screen.queryByText('Width')).toBeNull();
    expect(screen.queryByText('Height')).toBeNull();
    const rootMenu = screen.getByRole('menu');

    await user.hover(subTrigger);

    const width = await screen.findByRole('menuitem', { name: 'Width' });
    const submenu = width.closest('[role="menu"]');
    expect(submenu).not.toBeNull();
    expect(rootMenu.contains(submenu)).toBe(false);
    expect(screen.getByRole('menuitem', { name: 'Height' })).toBeInstanceOf(
      HTMLElement,
    );
  });

  it('focuses the first enabled action and restores trigger focus on Escape', async () => {
    const user = userEvent.setup();
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <button type='button'>Actions</button>
        </ContextMenu.Trigger>
        <ContextMenu.Content initialFocus='first-item'>
          <ContextMenu.Item onSelect={() => {}} disabled>
            Unavailable
          </ContextMenu.Item>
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

  it('skips a cold disabled submenu and navigates its place in compound order after enabling it', async () => {
    const user = userEvent.setup();
    const menu = (disabled: boolean) => (
      <ContextMenu>
        <ContextMenu.Trigger>
          <button type='button'>Compound actions</button>
        </ContextMenu.Trigger>
        <ContextMenu.Content initialFocus='first-item'>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger disabled={disabled}>
              Organize
            </ContextMenu.SubTrigger>
            <ContextMenu.SubContent>
              <ContextMenu.Item onSelect={() => {}}>Archive</ContextMenu.Item>
            </ContextMenu.SubContent>
          </ContextMenu.Sub>
          <ContextMenu.Item onSelect={() => {}}>Rename</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    );
    const { rerender } = render(menu(true));

    const trigger = screen.getByRole('button', {
      name: 'Compound actions',
    });
    trigger.focus();
    fireEvent.contextMenu(trigger);

    const organize = screen.getByRole('menuitem', {
      name: 'Organize',
    });
    expect(organize).toHaveProperty('disabled', true);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('menuitem', { name: 'Rename' }),
      ),
    );

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    rerender(menu(false));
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

describe('ContextMenu: selection', () => {
  it('opens a submenu by click, selects its item and closes both menus', async () => {
    // Skip userEvent's leading hover so the hover delay cannot satisfy this check.
    const user = userEvent.setup({ skipHover: true });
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

  it('ignores a disabled item and closes after an enabled action', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const onRename = vi.fn();
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <div>right-click me</div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={onDelete} destructive disabled>
            Delete
          </ContextMenu.Item>
          <ContextMenu.Item onSelect={onRename}>Rename</ContextMenu.Item>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger>Sizing</ContextMenu.SubTrigger>
            <ContextMenu.SubContent>
              <ContextMenu.Item onSelect={() => {}}>Width</ContextMenu.Item>
              <ContextMenu.Item onSelect={() => {}}>Height</ContextMenu.Item>
            </ContextMenu.SubContent>
          </ContextMenu.Sub>
        </ContextMenu.Content>
      </ContextMenu>,
    );
    openRoot();

    await user.click(screen.getByText('Delete'));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByRole('menuitem', { name: 'Sizing' })).toBeDefined();

    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(onRename).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
      expect(screen.queryByText('Sizing')).toBeNull();
    });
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
          <ContextMenu.Item onSelect={() => {}}>
            Detach instance
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    );
  }

  it('reports the expanded state across opening, toggle and outside dismissal', async () => {
    const user = userEvent.setup();
    render(<ButtonMenuFixture />);

    const trigger = screen.getByRole('button', { name: 'Instance options' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await user.click(trigger);
    await screen.findByRole('menuitem', { name: 'Detach instance' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    await user.click(trigger);
    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await user.click(trigger);
    await screen.findByRole('menuitem', { name: 'Detach instance' });

    await user.click(document.body);
    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('ContextMenu.ButtonTrigger: keyboard', () => {
  function ButtonMenuPairFixture() {
    return (
      <ContextMenu>
        <ContextMenu.ButtonTrigger label='Instance options'>
          …
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={() => {}}>
            Reset overrides
          </ContextMenu.Item>
          <ContextMenu.Item onSelect={() => {}}>
            Detach instance
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    );
  }

  const firstItem = () =>
    screen.getByRole('menuitem', { name: 'Reset overrides' });
  const lastItem = () =>
    screen.getByRole('menuitem', { name: 'Detach instance' });

  it('opens from the keyboard, focuses the expected item and restores trigger focus on Escape', async () => {
    const user = userEvent.setup();
    render(<ButtonMenuPairFixture />);
    const trigger = screen.getByRole('button', { name: 'Instance options' });
    trigger.focus();

    for (const [label, key, expectedItem] of [
      ['Enter', '{Enter}', firstItem],
      ['Space', ' ', firstItem],
      ['ArrowDown', '{ArrowDown}', firstItem],
      ['ArrowUp', '{ArrowUp}', lastItem],
    ] as const) {
      await user.keyboard(key);
      await waitFor(() =>
        expect(document.activeElement, label).toBe(expectedItem()),
      );

      await user.keyboard('{Escape}');
      await waitFor(() => expect(document.activeElement, label).toBe(trigger));
      expect(screen.queryByRole('menu')).toBeNull();
    }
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
});

describe('ContextMenu.Item: icon', () => {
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

describe('ContextMenu.Item: shortcut hint', () => {
  it('preserves the accessible command name and selects the row carrying a shortcut', async () => {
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

    await user.click(item);

    expect(onSelect).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull());
  });
});

describe('ContextMenu.SubTrigger: disabled', () => {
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

  // `disabled` flips at runtime: the row is greyed until the instance has
  // overrides to reset. That flip is the whole reason the reference is dropped
  // by passing `null` into `useMergeRefs` (a constant-length array) instead of
  // by shortening it, so it is the path that has to be pinned.
  it('blocks a disabled submenu on mount and after a runtime change', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const { rerender } = render(<DisabledSubFixture disabled />);
    await user.click(screen.getByRole('button', { name: 'Options' }));
    await screen.findByRole('menuitem', { name: 'Reset specific changes' });

    expect((subTrigger() as HTMLButtonElement).disabled).toBe(true);
    await user.hover(subTrigger());
    await user.click(subTrigger());
    await new Promise((resolve) =>
      setTimeout(resolve, PAST_HOVER_OPEN_DELAY_MS),
    );
    expect(screen.queryByRole('menuitem', { name: 'Fill' })).toBeNull();

    // Re-disabling detaches the existing hover listeners.
    await user.unhover(subTrigger());
    rerender(<DisabledSubFixture disabled={false} />);
    expect((subTrigger() as HTMLButtonElement).disabled).toBe(false);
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
});

describe('ContextMenu: dismissal', () => {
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
  // press is not treated as an outside press. Keep the behaviour that
  // narrowing must NOT cost: an ordinary press anywhere else still dismisses,
  // at every level of the compound.
  it('closes on an outside press with or without a submenu open', async () => {
    const user = userEvent.setup();
    render(<MenuFixture />);
    openRoot();
    expect(screen.getByText('Top item')).toBeDefined();

    await user.click(document.body);

    await waitFor(() => {
      expect(screen.queryByText('Top item')).toBeNull();
      expect(screen.queryByText('Sizing')).toBeNull();
    });

    // A child is portaled, so repeat the dismissal while both layers are open.
    const submenuUser = userEvent.setup({
      pointerEventsCheck: 0,
      skipHover: true,
    });
    openRoot();
    await submenuUser.click(screen.getByRole('menuitem', { name: 'Sizing' }));
    await screen.findByText('Width');

    await submenuUser.click(document.body);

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
        <ContextMenu.ButtonTrigger label='Account menu'>
          Account
        </ContextMenu.ButtonTrigger>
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
    const surface =
      menu.closest<HTMLElement>('[data-context-menu-content]') ?? menu;
    expect(surface.style.width).toBe('224px');
  });
});

describe('ContextMenu.OpenAt', () => {
  it('opens at a point as it mounts, focused on its first item; a choice reports itself', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const onDismiss = vi.fn();
    render(
      <ContextMenu appearance='inverted' onDismiss={onDismiss}>
        <ContextMenu.OpenAt x={40} y={60} />
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={onBack}>Back</ContextMenu.Item>
          <ContextMenu.Item onSelect={() => {}}>Cancel</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>,
    );
    const back = await screen.findByRole('menuitem', { name: 'Back' });
    await waitFor(() => expect(document.activeElement).toBe(back));
    await user.click(back);
    expect(onBack).toHaveBeenCalledOnce();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('reports Escape as a dismissal', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(
      <ContextMenu onDismiss={onDismiss}>
        <ContextMenu.OpenAt x={0} y={0} />
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={() => {}}>Back</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>,
    );
    await screen.findByRole('menuitem', { name: 'Back' });
    await user.keyboard('{Escape}');
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menuitem', { name: 'Back' })).toBeNull();
  });
});
