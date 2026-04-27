import { afterEach, describe, expect, it } from 'vitest';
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
