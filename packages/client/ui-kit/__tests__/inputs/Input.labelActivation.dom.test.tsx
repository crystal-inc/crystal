import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input } from '../../src/inputs/Input';

interface FieldProps {
  onChange?: (value: number) => void;
  onActivate?: (anchor: HTMLElement) => void;
  onScrubStart?: () => void;
  mixed?: boolean;
  pinned?: boolean;
  activating?: boolean;
}

function Field({
  onChange = vi.fn(),
  onActivate = vi.fn(),
  onScrubStart = vi.fn(),
  mixed = false,
  pinned = false,
  activating = true,
}: FieldProps) {
  return (
    <Input.Provider
      value={10}
      onChange={onChange}
      onScrubStart={onScrubStart}
      step={1}
      mixed={mixed}
    >
      <Input.Root>
        <Input.DragLabel
          activation={
            activating
              ? {
                  ariaLabel: 'Token binding: Width',
                  value: 'unbound',
                  glyph: <span>glyph</span>,
                  pinned,
                  onActivate,
                }
              : undefined
          }
        >
          W
        </Input.DragLabel>
        <Input.Value aria-label='Width' />
      </Input.Root>
    </Input.Provider>
  );
}

const slot = () => screen.getByRole('button', { name: 'Token binding: Width' });

function move(movementX: number, movementY = 0) {
  window.dispatchEvent(new MouseEvent('mousemove', { movementX, movementY }));
}

describe('<Input.DragLabel activation>', () => {
  beforeEach(() => {
    HTMLElement.prototype.requestPointerLock = vi.fn();
    Document.prototype.exitPointerLock = vi.fn();
  });
  afterEach(cleanup);

  it('a click without movement activates and never scrubs', async () => {
    const onActivate = vi.fn();
    const onChange = vi.fn();
    const onScrubStart = vi.fn();
    render(
      <Field onActivate={onActivate} onChange={onChange} onScrubStart={onScrubStart} />,
    );

    await userEvent.setup().click(slot());

    expect(onActivate).toHaveBeenCalledWith(slot());
    expect(onScrubStart).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(HTMLElement.prototype.requestPointerLock).not.toHaveBeenCalled();
  });

  it('movement under the threshold is still a click', () => {
    const onActivate = vi.fn();
    const onChange = vi.fn();
    render(<Field onActivate={onActivate} onChange={onChange} />);

    fireEvent.pointerDown(slot());
    act(() => {
      move(2, 1);
      window.dispatchEvent(new MouseEvent('mouseup'));
    });
    fireEvent.click(slot());

    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a drag past the threshold scrubs by the whole travel and swallows the release click', () => {
    const onActivate = vi.fn();
    const onChange = vi.fn();
    const onScrubStart = vi.fn();
    render(
      <Field onActivate={onActivate} onChange={onChange} onScrubStart={onScrubStart} />,
    );

    fireEvent.pointerDown(slot());
    act(() => {
      move(3);
      move(3);
    });
    expect(onScrubStart).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(16);
    expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe('16');

    act(() => window.dispatchEvent(new MouseEvent('mouseup')));
    fireEvent.click(slot());
    expect(onActivate).not.toHaveBeenCalled();

    // The next plain press is a click again.
    fireEvent.pointerDown(slot());
    act(() => window.dispatchEvent(new MouseEvent('mouseup')));
    fireEvent.click(slot());
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('Escape while a press is armed abandons it: the release click does not activate', () => {
    const onActivate = vi.fn();
    const onChange = vi.fn();
    render(<Field onActivate={onActivate} onChange={onChange} />);

    fireEvent.pointerDown(slot());
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    fireEvent.click(slot());
    expect(onActivate).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();

    // The next clean press is a click again.
    fireEvent.pointerDown(slot());
    act(() => window.dispatchEvent(new MouseEvent('mouseup')));
    fireEvent.click(slot());
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('a mixed field never scrubs but still activates', () => {
    const onActivate = vi.fn();
    const onChange = vi.fn();
    render(<Field mixed onActivate={onActivate} onChange={onChange} />);

    fireEvent.pointerDown(slot());
    act(() => {
      move(12);
      window.dispatchEvent(new MouseEvent('mouseup'));
    });
    fireEvent.click(slot());

    expect(onChange).not.toHaveBeenCalled();
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('keeps the label and the glyph in one cell, and shows the glyph when pinned', () => {
    const { rerender } = render(<Field />);
    const [idle, glyph] = Array.from(slot().children);
    expect(idle?.textContent).toBe('W');
    expect(glyph?.textContent).toBe('glyph');
    for (const cell of [idle, glyph]) {
      expect(cell?.className).toContain('col-start-1');
      expect(cell?.className).toContain('row-start-1');
    }
    expect(glyph?.className).toContain('invisible');
    expect(slot().getAttribute('value')).toBe('unbound');

    rerender(<Field pinned />);
    const [pinnedIdle, pinnedGlyph] = Array.from(slot().children);
    expect(pinnedIdle?.className).toContain('invisible');
    expect(pinnedGlyph?.className).not.toContain('invisible');
  });

  it('a label without an activation still scrubs on press, unchanged', () => {
    const onChange = vi.fn();
    render(<Field activating={false} onChange={onChange} />);
    expect(screen.queryByRole('button')).toBeNull();

    fireEvent.pointerDown(screen.getByText('W'));
    act(() => move(3));

    expect(onChange).toHaveBeenLastCalledWith(13);
  });
});
