import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { usePointerOwnership } from '../../src/color/usePointerOwnership';

afterEach(cleanup);

function Harness({
  onStart = vi.fn(),
  onUpdate = vi.fn(),
  onCommit = vi.fn(),
  onCancel = vi.fn(),
}: {
  onStart?: () => void;
  onUpdate?: (event: React.PointerEvent) => void;
  onCommit?: () => void;
  onCancel?: () => void;
}) {
  const pointer = usePointerOwnership({ onStart, onUpdate, onCommit, onCancel });
  return (
    <button aria-label="surface" {...pointer}>
      surface
    </button>
  );
}

function pointer(type: string, pointerId: number, clientX = 0): PointerEvent {
  return new PointerEvent(type, { bubbles: true, pointerId, clientX });
}

function installCapture(element: HTMLElement) {
  const captured = new Set<number>();
  element.setPointerCapture = vi.fn((id) => captured.add(id));
  element.hasPointerCapture = vi.fn((id) => captured.has(id));
  element.releasePointerCapture = vi.fn((id) => captured.delete(id));
}

describe('usePointerOwnership', () => {
  it('owns one pointer and ignores foreign move/up events', () => {
    const onUpdate = vi.fn();
    const onCommit = vi.fn();
    render(<Harness onUpdate={onUpdate} onCommit={onCommit} />);
    const surface = screen.getByLabelText('surface');
    installCapture(surface);

    fireEvent(surface, pointer('pointerdown', 7, 10));
    fireEvent(surface, pointer('pointermove', 8, 20));
    fireEvent(surface, pointer('pointerup', 8, 20));
    fireEvent(surface, pointer('pointermove', 7, 30));
    fireEvent(surface, pointer('pointerup', 7, 30));

    expect(onUpdate.mock.calls.map(([event]) => event.clientX)).toEqual([10, 30]);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it.each(['pointercancel', 'lostpointercapture'])('%s cancels instead of committing', (type) => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    render(<Harness onCommit={onCommit} onCancel={onCancel} />);
    const surface = screen.getByLabelText('surface');
    installCapture(surface);

    fireEvent(surface, pointer('pointerdown', 4));
    fireEvent(surface, pointer(type, 4));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('Escape and unmount each cancel an active ownership exactly once', () => {
    const onCancel = vi.fn();
    const view = render(<Harness onCancel={onCancel} />);
    const surface = screen.getByLabelText('surface');
    installCapture(surface);

    fireEvent(surface, pointer('pointerdown', 2));
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent(surface, pointer('pointerup', 2));
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent(surface, pointer('pointerdown', 3));
    view.unmount();
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('does not bubble drag start into a parent add action', () => {
    const parentPointerDown = vi.fn();
    render(
      <div onPointerDown={parentPointerDown}>
        <Harness />
      </div>,
    );
    const surface = screen.getByLabelText('surface');
    installCapture(surface);

    fireEvent(surface, pointer('pointerdown', 1));

    expect(parentPointerDown).not.toHaveBeenCalled();
  });
});
