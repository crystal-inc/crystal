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
        <div data-testid="trigger">right-click me</div>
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
  fireEvent.contextMenu(screen.getByTestId('trigger'));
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
    expect(document.querySelector('[data-submenu-trigger]')).not.toBeNull();
    // …but its SubContent items are NOT mounted yet.
    expect(screen.queryByText('Width')).toBeNull();
    expect(screen.queryByText('Height')).toBeNull();
  });
});

describe('ContextMenu — submenu open', () => {
  it('reveals SubContent items when the SubTrigger is hovered', async () => {
    const user = userEvent.setup();
    render(<MenuFixture />);
    openRoot();

    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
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

    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    await user.click(subTrigger);

    await waitFor(() => {
      expect(screen.getByText('Width')).toBeDefined();
    });
  });

  it('portals SubContent to document.body, outside the SubTrigger subtree', async () => {
    const user = userEvent.setup();
    render(<MenuFixture />);
    openRoot();

    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    await user.hover(subTrigger);

    await waitFor(() => {
      const subContent = document.body.querySelector(
        '[role="menu"][data-submenu-content]',
      ) as HTMLElement | null;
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

    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    await user.click(subTrigger);

    await screen.findByText('Width');
    const widthItem = Array.from(
      document.querySelectorAll('[data-submenu-content] [data-menu-item]'),
    ).find((el) => el.textContent === 'Width') as HTMLElement;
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
          <div data-testid="trigger">right-click me</div>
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

describe('ContextMenu — dismissal', () => {
  it('Escape closes the menu', async () => {
    const user = userEvent.setup();
    render(<MenuFixture />);
    openRoot();
    expect(screen.getByText('Top item')).toBeDefined();

    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByText('Top item')).toBeNull();
      expect(screen.queryByText('Sizing')).toBeNull();
    });
  });
});
