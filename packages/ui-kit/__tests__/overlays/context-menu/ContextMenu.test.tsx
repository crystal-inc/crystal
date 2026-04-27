import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ContextMenu } from '../../../src/overlays/context-menu/ContextMenu';

afterEach(() => {
  // RTL auto-cleans up between tests, but be explicit about timer state.
});

describe('ContextMenu submenu compound parts', () => {
  it('renders SubTrigger when menu is open and keeps SubContent hidden initially', () => {
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <div data-testid="trigger">right-click me</div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={() => {}}>Top item</ContextMenu.Item>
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

    const trigger = screen.getByTestId('trigger');
    fireEvent.contextMenu(trigger);

    // Root menu should now be open and contain the SubTrigger label.
    expect(screen.getByText('Sizing')).toBeDefined();

    // SubContent items must NOT be in the DOM yet (closed state).
    expect(screen.queryByText('Width')).toBeNull();
    expect(screen.queryByText('Height')).toBeNull();
  });
});

describe('ContextMenu submenu hover-open', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens SubContent 150ms after mouseEnter on SubTrigger', () => {
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <div data-testid="trigger">right-click me</div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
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

    fireEvent.contextMenu(screen.getByTestId('trigger'));

    // Root menu open, SubTrigger present.
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement | null;
    expect(subTrigger).not.toBeNull();

    // Hover starts the open timer but submenu stays closed immediately.
    fireEvent.mouseEnter(subTrigger!);
    expect(screen.queryByText('Width')).toBeNull();
    expect(screen.queryByText('Height')).toBeNull();

    // Advance just under 150ms — still closed.
    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(screen.queryByText('Width')).toBeNull();

    // Cross the 150ms threshold — submenu opens.
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByText('Width')).toBeDefined();
    expect(screen.getByText('Height')).toBeDefined();
  });

  it('mouseLeave before 150ms cancels the pending open', () => {
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <div data-testid="trigger">right-click me</div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger>Sizing</ContextMenu.SubTrigger>
            <ContextMenu.SubContent>
              <ContextMenu.Item onSelect={() => {}}>Width</ContextMenu.Item>
            </ContextMenu.SubContent>
          </ContextMenu.Sub>
        </ContextMenu.Content>
      </ContextMenu>,
    );

    fireEvent.contextMenu(screen.getByTestId('trigger'));
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;

    fireEvent.mouseEnter(subTrigger);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.mouseLeave(subTrigger);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    // Submenu should never have opened.
    expect(screen.queryByText('Width')).toBeNull();
  });
});

describe('ContextMenu submenu keyboard nav', () => {
  it('opens submenu on ArrowRight when SubTrigger is focused', () => {
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <div data-testid="trigger">right-click me</div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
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

    fireEvent.contextMenu(screen.getByTestId('trigger'));
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    expect(subTrigger).not.toBeNull();

    // Focus the SubTrigger and press ArrowRight.
    subTrigger.focus();
    fireEvent.keyDown(subTrigger, { key: 'ArrowRight' });

    expect(screen.getByText('Width')).toBeDefined();
    expect(screen.getByText('Height')).toBeDefined();
  });

  it('closes submenu on ArrowLeft from inside SubContent', () => {
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <div data-testid="trigger">right-click me</div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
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

    fireEvent.contextMenu(screen.getByTestId('trigger'));
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    subTrigger.focus();
    fireEvent.keyDown(subTrigger, { key: 'ArrowRight' });

    const subContent = document.querySelector('[data-submenu-content]') as HTMLElement;
    expect(subContent).not.toBeNull();
    expect(screen.getByText('Width')).toBeDefined();

    // ArrowLeft inside SubContent — submenu closes, focus returns to SubTrigger.
    fireEvent.keyDown(subContent, { key: 'ArrowLeft' });

    expect(screen.queryByText('Width')).toBeNull();
    expect(screen.queryByText('Height')).toBeNull();
    expect(document.activeElement).toBe(subTrigger);
    // Root menu must still be open.
    expect(screen.getByText('Sizing')).toBeDefined();
  });

  it('Escape from submenu closes the whole menu (root + sub)', () => {
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <div data-testid="trigger">right-click me</div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger>Sizing</ContextMenu.SubTrigger>
            <ContextMenu.SubContent>
              <ContextMenu.Item onSelect={() => {}}>Width</ContextMenu.Item>
            </ContextMenu.SubContent>
          </ContextMenu.Sub>
        </ContextMenu.Content>
      </ContextMenu>,
    );

    fireEvent.contextMenu(screen.getByTestId('trigger'));
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    subTrigger.focus();
    fireEvent.keyDown(subTrigger, { key: 'ArrowRight' });

    const subContent = document.querySelector('[data-submenu-content]') as HTMLElement;
    expect(subContent).not.toBeNull();

    // Escape from inside the submenu should close BOTH (it bubbles to window-level handler).
    fireEvent.keyDown(subContent, { key: 'Escape' });

    expect(screen.queryByText('Sizing')).toBeNull();
    expect(screen.queryByText('Width')).toBeNull();
  });
});

describe('ContextMenu submenu mouse selection', () => {
  it('fires onSelect and closes when a portalled SubContent item is clicked with the mouse', () => {
    const onWidth = vi.fn();
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <div data-testid="trigger">right-click me</div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger>Sizing</ContextMenu.SubTrigger>
            <ContextMenu.SubContent>
              <ContextMenu.Item onSelect={onWidth}>Width</ContextMenu.Item>
              <ContextMenu.Item onSelect={() => {}}>Height</ContextMenu.Item>
            </ContextMenu.SubContent>
          </ContextMenu.Sub>
        </ContextMenu.Content>
      </ContextMenu>,
    );

    fireEvent.contextMenu(screen.getByTestId('trigger'));
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    subTrigger.focus();
    fireEvent.keyDown(subTrigger, { key: 'ArrowRight' });

    // Submenu is open and Width item exists in the portal.
    const widthItem = Array.from(
      document.querySelectorAll('[data-submenu-content] [data-menu-item]'),
    ).find((el) => el.textContent === 'Width') as HTMLElement | undefined;
    expect(widthItem).toBeDefined();

    // Simulate the real browser sequence: pointerdown (which used to trigger
    // outside-click → close), then click (which fires onSelect).
    fireEvent.pointerDown(widthItem!);
    fireEvent.click(widthItem!);

    expect(onWidth).toHaveBeenCalledTimes(1);
    // After selection, the whole menu should be closed.
    expect(screen.queryByText('Sizing')).toBeNull();
    expect(screen.queryByText('Width')).toBeNull();
  });
});

describe('ContextMenu submenu portal target', () => {
  it('renders SubContent into document.body via portal, outside the root menu Content', () => {
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <div data-testid="trigger">right-click me</div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger>Sizing</ContextMenu.SubTrigger>
            <ContextMenu.SubContent>
              <ContextMenu.Item onSelect={() => {}}>Width</ContextMenu.Item>
            </ContextMenu.SubContent>
          </ContextMenu.Sub>
        </ContextMenu.Content>
      </ContextMenu>,
    );

    fireEvent.contextMenu(screen.getByTestId('trigger'));
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    subTrigger.focus();
    fireEvent.keyDown(subTrigger, { key: 'ArrowRight' });

    const subContent = document.body.querySelector(
      '[role="menu"][data-submenu-content]',
    ) as HTMLElement | null;
    expect(subContent).not.toBeNull();

    // The SubContent should be a direct portal target on document.body, not
    // nested inside the SubTrigger (which lives inside the root menu Content).
    expect(subTrigger.contains(subContent)).toBe(false);
  });
});
