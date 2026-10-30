import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input } from '../../src/inputs/Input';
import {
  installHapticPerformer,
  type HapticFeedback,
} from '../../src/feedback/haptics';

let now = 0;
let felt: HapticFeedback[] = [];
let uninstall: () => void = () => {};

beforeEach(() => {
  now = 1_000;
  felt = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  uninstall = installHapticPerformer((feedback) => felt.push(feedback));
});

afterEach(() => {
  Object.defineProperty(document, 'pointerLockElement', {
    configurable: true,
    value: null,
  });
  uninstall();
  cleanup();
  vi.restoreAllMocks();
});

function Field({
  onChange,
  value = 3,
  max = 12,
  shiftSnapStep,
  detentEvery = 5,
}: {
  onChange: (value: number) => void;
  value?: number;
  max?: number;
  shiftSnapStep?: number;
  detentEvery?: number;
}) {
  return (
    <Input.Provider
      value={value}
      onChange={onChange}
      min={0}
      max={max}
      shiftSnapStep={shiftSnapStep}
      haptics={{ detentEvery }}
    >
      <Input.Root>
        <Input.DragLabel>Angle</Input.DragLabel>
        <Input.Value aria-label='Angle value' />
      </Input.Root>
    </Input.Provider>
  );
}

/** One scrub movement, `ms` after the previous one. */
const drag = (movementX: number, ms = 100) => {
  now += ms;
  fireEvent.mouseMove(window, { movementX });
};

it('ticks while scrubbing, marks detents and the limit, and paces the ticks', () => {
  render(<Field onChange={vi.fn()} />);
  fireEvent.pointerDown(screen.getByText('Angle'));
  // Outside pointer lock the scrub follows cursor position, so lock it.
  Object.defineProperty(document, 'pointerLockElement', {
    configurable: true,
    value: screen.getByText('Angle'),
  });

  drag(1); // 4
  drag(1); // 5, a detent
  drag(1); // 6
  drag(10); // 12, held at the limit
  drag(1); // still 12
  drag(-1); // 11
  drag(-1, 5); // 10, a detent: never paced
  drag(-1, 5); // 9: a tick too soon after the last one
  fireEvent.mouseUp(window);

  expect(felt).toEqual(['tick', 'detent', 'tick', 'limit', 'tick', 'detent']);
});

it('stays silent when no performer is installed', () => {
  uninstall();
  const onChange = vi.fn();
  render(<Field onChange={onChange} />);
  fireEvent.pointerDown(screen.getByText('Angle'));
  Object.defineProperty(document, 'pointerLockElement', {
    configurable: true,
    value: screen.getByText('Angle'),
  });
  drag(1);
  fireEvent.mouseUp(window);
  expect(onChange).toHaveBeenCalledWith(4);
  expect(felt).toEqual([]);
});

it('uses snapped displayed values for feedback and keeps modifier changes silent', async () => {
  const onChange = vi.fn();
  render(
    <Field
      onChange={onChange}
      value={23}
      max={100}
      shiftSnapStep={15}
      detentEvery={45}
    />,
  );
  const user = userEvent.setup();
  const label = screen.getByText('Angle');
  await user.pointer({ target: label, keys: '[MouseLeft>]' });
  Object.defineProperty(document, 'pointerLockElement', {
    configurable: true,
    value: label,
  });
  await user.keyboard('[ShiftLeft>]');
  expect(onChange).not.toHaveBeenCalled();
  expect(felt).toEqual([]);

  now += 100;
  fireEvent.mouseMove(window, { movementX: 1, shiftKey: true }); // 30
  now += 100;
  fireEvent.mouseMove(window, { movementX: 1, shiftKey: true }); // still 30
  expect(felt).toEqual(['tick']);
  now += 100;
  fireEvent.mouseMove(window, { movementX: 20, shiftKey: true }); // 45
  expect(felt).toEqual(['tick', 'detent']);
  await user.keyboard('[/ShiftLeft]');
  expect(felt).toEqual(['tick', 'detent']);
  drag(1); // 46, from the last displayed value
  await user.pointer('[/MouseLeft]');

  expect(onChange.mock.calls.map(([value]) => value)).toEqual([30, 30, 45, 46]);
  expect(felt).toEqual(['tick', 'detent', 'tick']);
});

it('marks a snapped non-grid limit once and resumes from the displayed value', async () => {
  const onChange = vi.fn();
  render(
    <Field
      onChange={onChange}
      value={23}
      max={43}
      shiftSnapStep={15}
      detentEvery={45}
    />,
  );
  const user = userEvent.setup();
  const label = screen.getByText('Angle');
  await user.pointer({ target: label, keys: '[MouseLeft>]' });
  Object.defineProperty(document, 'pointerLockElement', {
    configurable: true,
    value: label,
  });
  await user.keyboard('[ShiftLeft>]');
  now += 100;
  // The accumulator is within range, but snapping 38 to 45 reaches max 43.
  fireEvent.mouseMove(window, { movementX: 15, shiftKey: true });
  expect(onChange).toHaveBeenLastCalledWith(43);
  expect(felt).toEqual(['limit']);
  now += 100;
  fireEvent.mouseMove(window, { movementX: 10, shiftKey: true });
  expect(felt).toEqual(['limit']);
  now += 100;
  fireEvent.mouseMove(window, { movementX: -7, shiftKey: true }); // 30
  await user.keyboard('[/ShiftLeft]');
  drag(1); // 31, preserving the snap when Shift is released
  await user.pointer('[/MouseLeft]');

  expect(onChange.mock.calls.map(([value]) => value)).toEqual([43, 43, 30, 31]);
  expect(felt).toEqual(['limit', 'tick', 'tick']);
});
