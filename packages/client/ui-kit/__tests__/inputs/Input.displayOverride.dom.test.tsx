import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input } from '../../src/inputs/Input';

afterEach(cleanup);

describe('<Input> display override', () => {
  it('shows composite text, edits from numeric value, and leaves it untouched on blur', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Input.Provider
        value={8}
        displayValueOverride='8, 16'
        onChange={onChange}
      >
        <Input.Root>
          <Input.Value aria-label='Horizontal padding' />
        </Input.Root>
      </Input.Provider>,
    );

    const field = screen.getByRole('textbox', {
      name: 'Horizontal padding',
    }) as HTMLInputElement;
    expect(field.value).toBe('8, 16');
    await user.click(field);
    expect(field.value).toBe('8');
    await user.tab();
    expect(onChange).not.toHaveBeenCalled();
    expect(field.value).toBe('8, 16');
  });

  it('shows the live number while scrubbing and the updated pair afterward', () => {
    HTMLElement.prototype.requestPointerLock = vi.fn(async function (
      this: HTMLElement,
    ) {
      Object.defineProperty(document, 'pointerLockElement', {
        configurable: true,
        value: this,
      });
    });
    Document.prototype.exitPointerLock = vi.fn(() => {
      Object.defineProperty(document, 'pointerLockElement', {
        configurable: true,
        value: null,
      });
    });
    const onChange = vi.fn();
    const field = (value: number, displayValueOverride: string) => (
      <Input.Provider
        value={value}
        displayValueOverride={displayValueOverride}
        onChange={onChange}
        scrubStepsPerPixel={1}
      >
        <Input.Root>
          <Input.DragLabel>Padding</Input.DragLabel>
          <Input.Value aria-label='Horizontal padding' />
        </Input.Root>
      </Input.Provider>
    );
    const { rerender } = render(field(8, '8, 16'));
    const input = screen.getByRole('textbox', {
      name: 'Horizontal padding',
    }) as HTMLInputElement;

    fireEvent.pointerDown(screen.getByText('Padding', { selector: 'span' }));
    fireEvent.mouseMove(window, { movementX: 20 });
    expect(onChange).toHaveBeenCalledWith(28);
    expect(input.value).toBe('28');

    fireEvent.mouseUp(window);
    rerender(field(28, '28, 16'));
    expect(input.value).toBe('28, 16');
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
