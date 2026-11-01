import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Panel, type PanelContextValue } from '@/shared/panel';

function setup() {
  const value: PanelContextValue = {
    state: {
      collapsed: false,
      size: 240,
      side: 'left',
      offset: 0,
      topOffset: 0,
    },
    actions: {
      toggle: vi.fn(),
      resize: vi.fn(),
      beginResize: vi.fn(),
      endResize: vi.fn(),
    },
    meta: { minSize: 100, maxSize: 600 },
  };
  const view = render(
    <Panel.Provider {...value}>
      <Panel.ResizeHandle />
    </Panel.Provider>,
  );
  const handle = screen.getByRole('separator');
  const captured = new Set<number>();
  Object.defineProperties(handle, {
    setPointerCapture: { value: (id: number) => captured.add(id) },
    hasPointerCapture: { value: (id: number) => captured.has(id) },
    releasePointerCapture: {
      value: (id: number) => {
        captured.delete(id);
        fireEvent.lostPointerCapture(handle, { pointerId: id });
      },
    },
  });
  const start = () => {
    const previous = new Set(document.body.children);
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 240, button: 0 });
    const overlay = [...document.body.children].find(
      (child) => !previous.has(child),
    );
    expect(overlay).toBeDefined();
    return overlay!;
  };
  return { ...view, value, handle, start };
}

afterEach(() => {
  cleanup();
  document.body.style.userSelect = '';
});

describe('Panel resize ownership', () => {
  it.each(['up', 'cancel', 'capture loss', 'blur', 'unmount'] as const)(
    'releases its blocking cursor layer exactly once on %s',
    (terminal) => {
      document.body.style.userSelect = 'text';
      const { handle, start, value, unmount } = setup();
      const overlay = start();
      expect(document.body.style.userSelect).toBe('none');
      if (terminal === 'up') fireEvent.pointerUp(handle, { pointerId: 1 });
      else if (terminal === 'cancel')
        fireEvent.pointerCancel(handle, { pointerId: 1 });
      else if (terminal === 'capture loss') {
        handle.releasePointerCapture(1);
        fireEvent.pointerUp(overlay, { pointerId: 1 });
      } else if (terminal === 'blur') fireEvent(window, new Event('blur'));
      else unmount();
      expect(overlay.isConnected).toBe(false);
      expect(document.body.style.userSelect).toBe('text');
      expect(value.actions.endResize).toHaveBeenCalledTimes(1);
      unmount();
      expect(value.actions.endResize).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps another pointer from resizing or ending the owned gesture, then accepts a new drag', () => {
    const { handle, start, value } = setup();
    const overlay = start();
    fireEvent.pointerMove(handle, { pointerId: 2, clientX: 300 });
    fireEvent.pointerUp(handle, { pointerId: 2 });
    expect(value.actions.resize).not.toHaveBeenCalled();
    expect(value.actions.endResize).not.toHaveBeenCalled();
    expect(overlay.isConnected).toBe(true);
    handle.releasePointerCapture(1);
    const next = start();
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 300 });
    expect(value.actions.resize).toHaveBeenCalledExactlyOnceWith(300);
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(next.isConnected).toBe(false);
    expect(value.actions.endResize).toHaveBeenCalledTimes(2);
  });
});
