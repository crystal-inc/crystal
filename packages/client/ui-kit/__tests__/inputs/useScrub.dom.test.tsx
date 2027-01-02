import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input } from '../../src/inputs/Input';
import {
  SCRUB_STEPS_PER_PIXEL,
  useScrub,
} from '../../src/inputs/Input/hooks/useScrub';

function Harness({ onCancel }: { onCancel: () => void }) {
  const scrub = useScrub({
    value: 10,
    onChange: vi.fn(),
    clamp: (value) => value,
    step: 1,
    // The mechanics below are stated a pixel per step.
    stepsPerPixel: 1,
    onScrubCancel: onCancel,
  });
  return <button onPointerDown={scrub.startScrub}>drag</button>;
}

function InputHarness({
  value = 10,
  onChange,
  min,
  max,
  step = 1,
  precision,
  typedPrecision,
  shiftSnapStep,
  scrubStepsPerPixel = 1,
  onScrubCancel,
  onScrubEnd,
}: {
  value?: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  typedPrecision?: number;
  shiftSnapStep?: number;
  /** The mechanics tests state movement a pixel per step. */
  scrubStepsPerPixel?: number;
  onScrubCancel?: () => void;
  onScrubEnd?: () => void;
}) {
  return (
    <Input.Provider
      value={value}
      onChange={onChange}
      step={step}
      precision={precision}
      typedPrecision={typedPrecision}
      shiftSnapStep={shiftSnapStep}
      scrubStepsPerPixel={scrubStepsPerPixel}
      min={min}
      max={max}
      onScrubCancel={onScrubCancel}
      onScrubEnd={onScrubEnd}
    >
      <Input.Root>
        <Input.DragLabel>Width</Input.DragLabel>
        <Input.Value aria-label='Width value' />
      </Input.Root>
    </Input.Provider>
  );
}

describe('useScrub ownership', () => {
  beforeEach(() => {
    Object.defineProperty(document, 'pointerLockElement', {
      configurable: true,
      writable: true,
      value: null,
    });
    HTMLElement.prototype.requestPointerLock = vi.fn(async function (
      this: HTMLElement,
    ) {
      Object.defineProperty(document, 'pointerLockElement', {
        configurable: true,
        writable: true,
        value: this,
      });
    });
    Document.prototype.exitPointerLock = vi.fn(() => {
      Object.defineProperty(document, 'pointerLockElement', {
        configurable: true,
        writable: true,
        value: null,
      });
    });
  });
  afterEach(cleanup);

  it.each([false, true])(
    'snaps the absolute result with Shift without accelerating movement (locked: %s)',
    async (locked) => {
      if (!locked) HTMLElement.prototype.requestPointerLock = vi.fn();
      const change = vi.fn();
      const end = vi.fn();
      render(<InputHarness value={103} onChange={change} onScrubEnd={end} />);
      const user = userEvent.setup();
      const label = screen.getByText('Width');
      await user.pointer({
        target: label,
        keys: '[MouseLeft>]',
        coords: { clientX: 100 },
      });
      if (locked) {
        // userEvent does not model relative pointer-lock movement.
        fireEvent.mouseMove(window, { movementX: 4, buttons: 1 });
      } else {
        await user.pointer({ target: label, coords: { clientX: 104 } });
      }
      expect(change).toHaveBeenLastCalledWith(107);
      await user.keyboard('[ShiftLeft>]');
      expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('107');
      if (locked) {
        fireEvent.mouseMove(window, {
          movementX: 3,
          buttons: 1,
          shiftKey: true,
        });
      } else {
        await user.pointer({ target: label, coords: { clientX: 107 } });
      }
      expect(change).toHaveBeenLastCalledWith(110);
      expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('110');
      if (locked) {
        fireEvent.mouseMove(window, {
          movementX: 1,
          buttons: 1,
          shiftKey: true,
        });
      } else {
        await user.pointer({ target: label, coords: { clientX: 108 } });
      }
      expect(change).toHaveBeenLastCalledWith(110);
      await user.keyboard('[/ShiftLeft]');
      if (locked) {
        fireEvent.mouseMove(window, { movementX: 3, buttons: 1 });
      } else {
        await user.pointer({ target: label, coords: { clientX: 111 } });
      }
      expect(change).toHaveBeenLastCalledWith(113);
      await user.pointer('[/MouseLeft]');
      expect(end).toHaveBeenCalledOnce();
    },
  );

  it('starts each Shift segment from the visible value even with no movement between toggles', async () => {
    const change = vi.fn();
    render(<InputHarness value={103} onChange={change} />);
    const user = userEvent.setup();
    await user.pointer({
      target: screen.getByText('Width'),
      keys: '[MouseLeft>]',
    });
    await user.keyboard('[ShiftLeft>]');
    fireEvent.mouseMove(window, { movementX: 11, buttons: 1, shiftKey: true });
    expect(change).toHaveBeenLastCalledWith(110);
    await user.keyboard('[/ShiftLeft][ShiftLeft>]');
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('110');
    fireEvent.mouseMove(window, { movementX: 1, buttons: 1, shiftKey: true });
    expect(change).toHaveBeenLastCalledWith(110);
    await user.keyboard('[/ShiftLeft]');
    fireEvent.mouseMove(window, { movementX: 3, buttons: 1 });
    expect(change).toHaveBeenLastCalledWith(113);
    await user.pointer('[/MouseLeft]');
  });

  it.each([
    { value: 103, min: 0, max: 105, movement: 7, expected: 105 },
    { value: 7, min: 3, max: 100, movement: -7, expected: 3 },
  ])(
    'preserves a non-grid limit while Shift is held ($expected)',
    async ({ value, min, max, movement, expected }) => {
      const change = vi.fn();
      render(
        <InputHarness value={value} min={min} max={max} onChange={change} />,
      );
      const user = userEvent.setup();
      await user.pointer({
        target: screen.getByText('Width'),
        keys: '[MouseLeft>]',
      });
      await user.keyboard('[ShiftLeft>]');
      fireEvent.mouseMove(window, {
        movementX: movement,
        buttons: 1,
        shiftKey: true,
      });
      expect(change).toHaveBeenLastCalledWith(expected);
      await user.pointer('[/MouseLeft]');
    },
  );

  it('uses the supplied absolute snap interval and keeps Escape cancellation', async () => {
    const change = vi.fn();
    const cancel = vi.fn();
    render(
      <InputHarness
        value={23}
        shiftSnapStep={15}
        onChange={change}
        onScrubCancel={cancel}
      />,
    );
    const user = userEvent.setup();
    await user.pointer({
      target: screen.getByText('Width'),
      keys: '[MouseLeft>]',
    });
    await user.keyboard('[ShiftLeft>]');
    fireEvent.mouseMove(window, { movementX: 7, buttons: 1, shiftKey: true });
    expect(change).toHaveBeenLastCalledWith(30);
    await user.keyboard('{Escape}');
    expect(cancel).toHaveBeenCalledOnce();
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('23');
    await user.pointer('[/MouseLeft]');
  });

  it.each([
    { typedPrecision: undefined, typed: 3 },
    { typedPrecision: 2, typed: 2.75 },
  ])(
    'types $typed with typedPrecision $typedPrecision, and drags by whole steps either way',
    async ({ typedPrecision, typed }) => {
      const change = vi.fn();
      render(
        <InputHarness
          value={2.25}
          typedPrecision={typedPrecision}
          onChange={change}
        />,
      );
      const user = userEvent.setup();
      await user.click(screen.getByRole('textbox'));
      await user.keyboard('2.75{Enter}');
      expect(change).toHaveBeenLastCalledWith(typed);
      await user.pointer({
        target: screen.getByText('Width'),
        keys: '[MouseLeft>]',
      });
      fireEvent.mouseMove(window, { movementX: 4, buttons: 1 });
      expect(change).toHaveBeenLastCalledWith(6);
      await user.pointer('[/MouseLeft]');
    },
  );

  it('cancels an active scrub exactly once when its owner unmounts', () => {
    const onCancel = vi.fn();
    const view = render(<Harness onCancel={onCancel} />);
    fireEvent.pointerDown(view.getByRole('button'));

    view.unmount();

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(document.exitPointerLock).toHaveBeenCalledTimes(1);
  });

  it('flushes the scrubbed value before calling the external preview', () => {
    let valueSeenByPreview = '';
    const view = render(
      <InputHarness
        onChange={() => {
          valueSeenByPreview = (
            screen.getByLabelText('Width value') as HTMLInputElement
          ).value;
        }}
      />,
    );

    fireEvent.pointerDown(screen.getByText('Width'));
    fireEvent(
      window,
      new MouseEvent('mousemove', { bubbles: true, movementX: 3 }),
    );

    expect(valueSeenByPreview).toBe('13');
    expect(
      (screen.getByLabelText('Width value') as HTMLInputElement).value,
    ).toBe('13');

    fireEvent.mouseUp(window);
    expect(
      (screen.getByLabelText('Width value') as HTMLInputElement).value,
    ).toBe('13');

    // Once the controlled value catches up, a later undo back to the original
    // value must not resurrect the completed gesture's stale draft.
    view.rerender(<InputHarness value={13} onChange={vi.fn()} />);
    view.rerender(<InputHarness value={10} onChange={vi.fn()} />);
    expect(
      (screen.getByLabelText('Width value') as HTMLInputElement).value,
    ).toBe('10');
  });

  it('uses CSS cursor distance before pointer lock and relative motion after the grant', async () => {
    HTMLElement.prototype.requestPointerLock = vi.fn();
    render(<InputHarness onChange={() => {}} />);
    const label = screen.getByText('Width');
    const user = userEvent.setup();
    await user.pointer({
      target: label,
      keys: '[MouseLeft>]',
      coords: { clientX: 100, clientY: 100 },
    });

    // Outside pointer lock the cursor travels in CSS pixels. movementX can
    // instead use device pixels (here: a 2x display).
    fireEvent(
      window,
      Object.assign(
        new MouseEvent('pointermove', {
          clientX: 103,
          clientY: 100,
          movementX: 6,
          buttons: 1,
        }),
        { pointerId: 1 },
      ),
    );
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('13');
    fireEvent(
      window,
      Object.assign(
        new MouseEvent('pointermove', {
          clientX: 101,
          clientY: 100,
          movementX: -4,
          buttons: 1,
        }),
        { pointerId: 1 },
      ),
    );
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('11');

    Object.defineProperty(document, 'pointerLockElement', {
      configurable: true,
      writable: true,
      value: label,
    });
    await user.pointer({ target: label, coords: { clientX: 105 } });
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('11');
    fireEvent.mouseMove(window, { clientX: 101, movementX: 2 });
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('13');
    await user.pointer('[/MouseLeft]');
  });

  it('follows a held primary pointer drag and ends on its release', async () => {
    HTMLElement.prototype.requestPointerLock = vi.fn();
    const writes: number[] = [];
    const end = vi.fn();
    render(
      <InputHarness onChange={(next) => writes.push(next)} onScrubEnd={end} />,
    );
    const user = userEvent.setup();
    const label = screen.getByText('Width');
    label.setPointerCapture = vi.fn();
    label.hasPointerCapture = vi.fn(() => true);
    label.releasePointerCapture = vi.fn();
    await user.pointer({
      target: label,
      keys: '[MouseLeft>]',
      coords: { clientX: 100 },
    });
    expect(label.setPointerCapture).toHaveBeenCalledWith(1);
    await user.pointer({ target: document.body, coords: { clientX: 103 } });
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('13');
    await user.pointer({ target: document.body, coords: { clientX: 101 } });
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('11');
    await user.pointer('[/MouseLeft]');
    expect(end).toHaveBeenCalledOnce();
    expect(label.releasePointerCapture).toHaveBeenCalledWith(1);
    await user.pointer({ target: label, coords: { clientX: 120 } });
    expect(writes).toEqual([13, 11]);
  });

  it('ends a release delivered before React renders the active gesture', () => {
    HTMLElement.prototype.requestPointerLock = vi.fn();
    const end = vi.fn();
    const change = vi.fn();
    render(<InputHarness onChange={change} onScrubEnd={end} />);
    act(() => {
      fireEvent.pointerDown(screen.getByText('Width'));
      fireEvent.pointerUp(window);
    });
    expect(end).toHaveBeenCalledOnce();
    fireEvent.mouseMove(window, { clientX: 120 });
    expect(change).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'ends when left is released while another mouse button remains held (pointer lock: %s)',
    async (locked) => {
      if (!locked) HTMLElement.prototype.requestPointerLock = vi.fn();
      const writes: number[] = [];
      const end = vi.fn();
      render(
        <InputHarness
          onChange={(next) => writes.push(next)}
          onScrubEnd={end}
        />,
      );
      const user = userEvent.setup();
      const label = screen.getByText('Width');
      await user.pointer({
        target: label,
        keys: '[MouseLeft>]',
        coords: { clientX: 100 },
      });
      if (locked) {
        fireEvent.mouseMove(window, { movementX: 3, buttons: 1 });
      } else {
        await user.pointer({ target: label, coords: { clientX: 103 } });
      }
      await user.pointer('[MouseRight>]');
      await user.pointer('[/MouseLeft]');
      await user.pointer({ target: label, coords: { clientX: 120 } });
      expect(end).toHaveBeenCalledOnce();
      await user.pointer('[/MouseRight]');
      expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('13');
      expect(writes).toEqual([13]);
      expect(end).toHaveBeenCalledOnce();
    },
  );

  it('cancels the owning pointer and ignores another pointer release', async () => {
    HTMLElement.prototype.requestPointerLock = vi.fn();
    const cancel = vi.fn();
    const end = vi.fn();
    render(
      <InputHarness
        onChange={() => {}}
        onScrubEnd={end}
        onScrubCancel={cancel}
      />,
    );
    const user = userEvent.setup();
    const label = screen.getByText('Width');
    await user.pointer({
      target: label,
      keys: '[MouseLeft>]',
      coords: { clientX: 100 },
    });
    fireEvent(
      window,
      Object.assign(new MouseEvent('pointerup'), { pointerId: 2 }),
    );
    await user.pointer({ target: label, coords: { clientX: 103 } });
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('13');
    fireEvent(
      window,
      Object.assign(new MouseEvent('pointercancel'), { pointerId: 1 }),
    );
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('10');
    expect(cancel).toHaveBeenCalledOnce();
    await user.pointer('[/MouseLeft]');
    expect(end).not.toHaveBeenCalled();
  });

  it('does not turn a click into scrubbing on subsequent hover', async () => {
    HTMLElement.prototype.requestPointerLock = vi.fn();
    const writes: number[] = [];
    render(<InputHarness onChange={(next) => writes.push(next)} />);
    const user = userEvent.setup();
    const label = screen.getByText('Width');
    await user.pointer({
      target: label,
      keys: '[MouseLeft>]',
      coords: { clientX: 100 },
    });
    await user.pointer('[/MouseLeft]');
    await user.pointer({ target: label, coords: { clientX: 120 } });
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('10');
    expect(writes).toEqual([]);
  });

  it('keeps scrubbing by cursor position when pointer lock is rejected', async () => {
    HTMLElement.prototype.requestPointerLock = vi.fn(() =>
      Promise.reject(new Error('Pointer lock unavailable')),
    );
    render(<InputHarness onChange={() => {}} />);
    const user = userEvent.setup();
    await user.pointer({
      target: screen.getByText('Width'),
      keys: '[MouseLeft>]',
      coords: { clientX: 100 },
    });
    await user.pointer({ target: document.body, coords: { clientX: 105 } });
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('15');
    await user.pointer('[/MouseLeft]');
  });

  it('cancels when the browser releases pointer lock without delivering Escape', () => {
    const cancel = vi.fn();
    render(<InputHarness onChange={() => {}} onScrubCancel={cancel} />);
    fireEvent.pointerDown(screen.getByText('Width'));
    document.dispatchEvent(new Event('pointerlockchange'));
    fireEvent.mouseMove(window, { movementX: 3 });
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('13');

    Object.defineProperty(document, 'pointerLockElement', {
      configurable: true,
      value: null,
    });
    fireEvent(document, new Event('pointerlockchange'));
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('10');
    expect(cancel).toHaveBeenCalledOnce();
    fireEvent.mouseUp(window);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('releases a legacy pointer lock granted after the gesture ended', () => {
    // Older WebViews return void and report the asynchronous grant via an event.
    HTMLElement.prototype.requestPointerLock = vi.fn();
    render(<InputHarness onChange={() => {}} />);
    const label = screen.getByText('Width');
    fireEvent.pointerDown(label);
    fireEvent.pointerUp(window);
    Object.defineProperty(document, 'pointerLockElement', {
      configurable: true,
      value: label,
    });
    fireEvent(document, new Event('pointerlockchange'));
    expect(document.pointerLockElement).toBeNull();
  });

  it('accumulates small motions without rounding each movement away', () => {
    render(<InputHarness value={10} step={0.1} onChange={() => {}} />);
    fireEvent.pointerDown(screen.getByText('Width'));
    for (let i = 0; i < 6; i++) fireEvent.mouseMove(window, { movementX: 1 });
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('11');
    fireEvent.mouseMove(window, { movementX: -6 });
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('10');
    fireEvent.mouseUp(window);
  });

  it.each([
    {
      value: 98,
      min: 0,
      max: 100,
      outward: 30,
      inward: -1,
      boundary: '100',
      reversed: '99',
    },
    {
      value: 2,
      min: 0,
      max: 100,
      outward: -30,
      inward: 1,
      boundary: '0',
      reversed: '1',
    },
  ])(
    'responds immediately on reversing at a limit ($boundary)',
    ({ value, min, max, outward, inward, boundary, reversed }) => {
      render(
        <InputHarness value={value} min={min} max={max} onChange={() => {}} />,
      );
      fireEvent.pointerDown(screen.getByText('Width'));
      fireEvent.mouseMove(window, { movementX: outward });
      expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe(
        boundary,
      );
      fireEvent.mouseMove(window, { movementX: inward });
      expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe(
        reversed,
      );
      fireEvent.mouseUp(window);
    },
  );

  it('shows the live scrub when the number was already focused for typing', async () => {
    const writes: number[] = [];
    const view = render(
      <InputHarness onChange={(next) => writes.push(next)} />,
    );
    const user = userEvent.setup();
    const input = screen.getByRole<HTMLInputElement>('textbox');
    await user.click(input);
    fireEvent.pointerDown(screen.getByText('Width'));
    fireEvent.mouseMove(window, { movementX: 3 });
    expect(input.value).toBe('13');
    fireEvent.mouseUp(window);
    expect(input.value).toBe('13');
    view.unmount();
    expect(writes).toEqual([13]);
  });
});

it('moves three steps every four pixels by default', () => {
  const change = vi.fn();
  render(
    <Input.Provider value={10} onChange={change} step={1}>
      <Input.Root>
        <Input.DragLabel>Width</Input.DragLabel>
        <Input.Value aria-label='Width value' />
      </Input.Root>
    </Input.Provider>,
  );
  expect(SCRUB_STEPS_PER_PIXEL).toBe(0.75);
  fireEvent.pointerDown(screen.getByText('Width'), { clientX: 100 });
  fireEvent.mouseMove(window, { movementX: 8, buttons: 1 });
  expect(change).toHaveBeenLastCalledWith(16);
});
