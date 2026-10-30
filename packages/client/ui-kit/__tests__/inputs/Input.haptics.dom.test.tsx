import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

function Field({ onChange }: { onChange: (value: number) => void }) {
  return (
    <Input.Provider
      value={3}
      onChange={onChange}
      min={0}
      max={12}
      haptics={{ detentEvery: 5 }}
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
