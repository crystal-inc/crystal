import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ContextMenu } from '../../../src/overlays/context-menu/ContextMenu';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
});

function mount(element: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
}

function rightClick(target: Element) {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: 50,
    clientY: 50,
  });
  act(() => {
    target.dispatchEvent(event);
  });
}

// React maps onMouseEnter / onMouseLeave to native mouseover / mouseout with a
// `relatedTarget` outside the element. Synthesize that here.
function mouseEnter(target: Element) {
  const event = new MouseEvent('mouseover', {
    bubbles: true,
    cancelable: true,
    relatedTarget: document.body,
  });
  act(() => {
    target.dispatchEvent(event);
  });
}

function mouseLeave(target: Element) {
  const event = new MouseEvent('mouseout', {
    bubbles: true,
    cancelable: true,
    relatedTarget: document.body,
  });
  act(() => {
    target.dispatchEvent(event);
  });
}

describe('ContextMenu submenu compound parts', () => {
  it('renders SubTrigger when menu is open and keeps SubContent hidden initially', () => {
    mount(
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

    const trigger = document.querySelector('[data-testid="trigger"]');
    expect(trigger).not.toBeNull();
    rightClick(trigger!);

    // Root menu should now be open and contain the SubTrigger label.
    expect(document.body.textContent).toContain('Sizing');

    // SubContent items must NOT be in the DOM yet (closed state).
    expect(document.body.textContent).not.toContain('Width');
    expect(document.body.textContent).not.toContain('Height');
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
    mount(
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

    const trigger = document.querySelector('[data-testid="trigger"]');
    expect(trigger).not.toBeNull();
    rightClick(trigger!);

    // Root menu open, SubTrigger present.
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement | null;
    expect(subTrigger).not.toBeNull();

    // Hover starts the open timer but submenu stays closed immediately.
    mouseEnter(subTrigger!);
    expect(document.body.textContent).not.toContain('Width');
    expect(document.body.textContent).not.toContain('Height');

    // Advance just under 150ms — still closed.
    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(document.body.textContent).not.toContain('Width');

    // Cross the 150ms threshold — submenu opens.
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(document.body.textContent).toContain('Width');
    expect(document.body.textContent).toContain('Height');
  });

  it('mouseLeave before 150ms cancels the pending open', () => {
    mount(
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

    rightClick(document.querySelector('[data-testid="trigger"]')!);
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;

    mouseEnter(subTrigger);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    mouseLeave(subTrigger);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    // Submenu should never have opened.
    expect(document.body.textContent).not.toContain('Width');
  });
});

describe('ContextMenu submenu keyboard nav', () => {
  function keyDown(target: Element, key: string) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    act(() => {
      target.dispatchEvent(event);
    });
  }

  it('opens submenu on ArrowRight when SubTrigger is focused', () => {
    mount(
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

    rightClick(document.querySelector('[data-testid="trigger"]')!);
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    expect(subTrigger).not.toBeNull();

    // Focus the SubTrigger and press ArrowRight.
    subTrigger.focus();
    keyDown(subTrigger, 'ArrowRight');

    expect(document.body.textContent).toContain('Width');
    expect(document.body.textContent).toContain('Height');
  });

  it('closes submenu on ArrowLeft from inside SubContent', () => {
    mount(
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

    rightClick(document.querySelector('[data-testid="trigger"]')!);
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    subTrigger.focus();
    keyDown(subTrigger, 'ArrowRight');

    const subContent = document.querySelector('[data-submenu-content]') as HTMLElement;
    expect(subContent).not.toBeNull();
    expect(document.body.textContent).toContain('Width');

    // ArrowLeft inside SubContent — submenu closes, focus returns to SubTrigger.
    keyDown(subContent, 'ArrowLeft');

    expect(document.body.textContent).not.toContain('Width');
    expect(document.body.textContent).not.toContain('Height');
    expect(document.activeElement).toBe(subTrigger);
    // Root menu must still be open.
    expect(document.body.textContent).toContain('Sizing');
  });

  it('Escape from submenu closes the whole menu (root + sub)', () => {
    mount(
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

    rightClick(document.querySelector('[data-testid="trigger"]')!);
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    subTrigger.focus();
    keyDown(subTrigger, 'ArrowRight');

    const subContent = document.querySelector('[data-submenu-content]') as HTMLElement;
    expect(subContent).not.toBeNull();

    // Escape from inside the submenu should close BOTH (it bubbles to window-level handler).
    keyDown(subContent, 'Escape');

    expect(document.body.textContent).not.toContain('Sizing');
    expect(document.body.textContent).not.toContain('Width');
  });
});

describe('ContextMenu submenu mouse selection', () => {
  function keyDown(target: Element, key: string) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    act(() => {
      target.dispatchEvent(event);
    });
  }

  it('fires onSelect and closes when a portalled SubContent item is clicked with the mouse', () => {
    const onWidth = vi.fn();
    mount(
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

    rightClick(document.querySelector('[data-testid="trigger"]')!);
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    subTrigger.focus();
    keyDown(subTrigger, 'ArrowRight');

    // Submenu is open and Width item exists in the portal.
    const widthItem = Array.from(
      document.querySelectorAll('[data-submenu-content] [data-menu-item]'),
    ).find((el) => el.textContent === 'Width') as HTMLElement | undefined;
    expect(widthItem).toBeDefined();

    // Simulate the real browser sequence: pointerdown (which used to trigger
    // outside-click → close), then click (which fires onSelect).
    act(() => {
      widthItem!.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, cancelable: true }),
      );
    });
    act(() => {
      widthItem!.click();
    });

    expect(onWidth).toHaveBeenCalledTimes(1);
    // After selection, the whole menu should be closed.
    expect(document.body.textContent).not.toContain('Sizing');
    expect(document.body.textContent).not.toContain('Width');
  });
});

describe('ContextMenu submenu portal target', () => {
  function keyDown(target: Element, key: string) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    act(() => {
      target.dispatchEvent(event);
    });
  }

  it('renders SubContent into document.body via portal, outside the root menu Content', () => {
    mount(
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

    rightClick(document.querySelector('[data-testid="trigger"]')!);
    const subTrigger = document.querySelector('[data-submenu-trigger]') as HTMLElement;
    subTrigger.focus();
    keyDown(subTrigger, 'ArrowRight');

    const subContent = document.body.querySelector(
      '[role="menu"][data-submenu-content]',
    ) as HTMLElement | null;
    expect(subContent).not.toBeNull();

    // The SubContent should be a direct portal target on document.body, not
    // nested inside the SubTrigger (which lives inside the root menu Content).
    expect(subTrigger.contains(subContent)).toBe(false);
  });
});
