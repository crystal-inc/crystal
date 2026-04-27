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

describe('ContextMenu submenu nesting', () => {
  it('supports 3-level nesting via React context shadowing — each level has independent open state', () => {
    render(
      <ContextMenu>
        <ContextMenu.Trigger>
          <div data-testid="trigger">right-click me</div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger>Lvl1</ContextMenu.SubTrigger>
            <ContextMenu.SubContent>
              <ContextMenu.Sub>
                <ContextMenu.SubTrigger>Lvl2</ContextMenu.SubTrigger>
                <ContextMenu.SubContent>
                  <ContextMenu.Sub>
                    <ContextMenu.SubTrigger>Lvl3</ContextMenu.SubTrigger>
                    <ContextMenu.SubContent>
                      <ContextMenu.Item onSelect={() => {}}>Leaf</ContextMenu.Item>
                    </ContextMenu.SubContent>
                  </ContextMenu.Sub>
                </ContextMenu.SubContent>
              </ContextMenu.Sub>
            </ContextMenu.SubContent>
          </ContextMenu.Sub>
        </ContextMenu.Content>
      </ContextMenu>,
    );

    // Right-click to open root menu.
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    expect(screen.getByText('Lvl1')).toBeDefined();
    // Lvl2 / Lvl3 / Leaf NOT yet visible — only Lvl1 SubTrigger is in root.
    expect(screen.queryByText('Lvl2')).toBeNull();
    expect(screen.queryByText('Lvl3')).toBeNull();
    expect(screen.queryByText('Leaf')).toBeNull();

    // Open Lvl1 by ArrowRight on its trigger.
    const lvl1Trigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    lvl1Trigger.focus();
    fireEvent.keyDown(lvl1Trigger, { key: 'ArrowRight' });
    expect(screen.getByText('Lvl2')).toBeDefined();
    expect(screen.queryByText('Lvl3')).toBeNull();
    expect(screen.queryByText('Leaf')).toBeNull();

    // Open Lvl2.
    // Two SubTriggers exist now (Lvl1 and Lvl2). The newest is the
    // most-recently rendered Lvl2 trigger; pick by text content.
    const triggers = Array.from(document.querySelectorAll('[data-submenu-trigger]')) as HTMLElement[];
    const lvl2Trigger = triggers.find((el) => el.textContent?.includes('Lvl2'))!;
    lvl2Trigger.focus();
    fireEvent.keyDown(lvl2Trigger, { key: 'ArrowRight' });
    expect(screen.getByText('Lvl3')).toBeDefined();
    expect(screen.queryByText('Leaf')).toBeNull();

    // Open Lvl3.
    const triggers2 = Array.from(document.querySelectorAll('[data-submenu-trigger]')) as HTMLElement[];
    const lvl3Trigger = triggers2.find((el) => el.textContent?.includes('Lvl3'))!;
    lvl3Trigger.focus();
    fireEvent.keyDown(lvl3Trigger, { key: 'ArrowRight' });
    expect(screen.getByText('Leaf')).toBeDefined();

    // Three independent SubContent panels are now open (Lvl1, Lvl2, Lvl3
    // SubContents). React's context shadowing means each <Sub> has its own
    // open-state context; closing the deepest one leaves the rest open.
    const subContents = document.querySelectorAll('[data-submenu-content]');
    expect(subContents.length).toBe(3);

    // Close Lvl3 with ArrowLeft from inside its SubContent.
    const lvl3Content = Array.from(subContents).find((el) => el.textContent?.includes('Leaf'))!;
    fireEvent.keyDown(lvl3Content, { key: 'ArrowLeft' });

    expect(screen.queryByText('Leaf')).toBeNull();
    // Lvl2 + Lvl1 panels remain open — proves independent open state.
    expect(screen.getByText('Lvl3')).toBeDefined();
    expect(screen.getByText('Lvl2')).toBeDefined();
    expect(screen.getByText('Lvl1')).toBeDefined();
  });
});
