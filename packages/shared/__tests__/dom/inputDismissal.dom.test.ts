// @vitest-environment jsdom
import { expect, it } from 'vitest';
import {
  createInputDismissalClickGuard,
  isInputDismissalClickBlocked,
  markInputDismissal,
} from '../../src/dom/inputDismissal';

function press() {
  const event = new PointerEvent('pointerdown', {
    pointerId: 1,
    clientX: 20,
    clientY: 30,
  });
  markInputDismissal(event);
  return event;
}

it('limits input dismissal to the owning event and the configured click action', () => {
  const event = press();
  expect(isInputDismissalClickBlocked(event, 'create-element')).toBe(true);
  expect(isInputDismissalClickBlocked(event, 'select-element')).toBe(false);
  expect(isInputDismissalClickBlocked(event, 'edit-element')).toBe(false);
  expect(
    isInputDismissalClickBlocked(
      new PointerEvent('pointerdown'),
      'create-element',
    ),
  ).toBe(false);
});

it('blocks only the dismissing DOM click and consumes it once', () => {
  const guard = createInputDismissalClickGuard('create-element', 5);
  guard.pointerDown(press());
  expect(guard.allowsClick(new MouseEvent('click', { detail: 1 }))).toBe(false);
  expect(guard.allowsClick(new MouseEvent('click', { detail: 1 }))).toBe(true);
});

it('allows a drag even when it returns to the original press position', () => {
  const guard = createInputDismissalClickGuard('create-element', 5);
  guard.pointerDown(press());
  guard.pointerMove(
    new PointerEvent('pointermove', {
      pointerId: 1,
      clientX: 30,
      clientY: 30,
    }),
  );
  guard.pointerMove(
    new PointerEvent('pointermove', {
      pointerId: 1,
      clientX: 20,
      clientY: 30,
    }),
  );
  expect(guard.allowsClick(new MouseEvent('click', { detail: 1 }))).toBe(true);
});

it('does not mistake another pointer or tiny motion for a drag', () => {
  const guard = createInputDismissalClickGuard('create-element', 5);
  guard.pointerDown(press());
  guard.pointerMove(
    new PointerEvent('pointermove', {
      pointerId: 2,
      clientX: 100,
      clientY: 100,
    }),
  );
  guard.pointerMove(
    new PointerEvent('pointermove', {
      pointerId: 1,
      clientX: 21,
      clientY: 30,
    }),
  );
  expect(guard.allowsClick(new MouseEvent('click', { detail: 1 }))).toBe(false);
});

it('keeps keyboard activation available and retires a cancelled press', () => {
  const guard = createInputDismissalClickGuard('create-element', 5);
  guard.pointerDown(press());
  expect(guard.allowsClick(new MouseEvent('click', { detail: 0 }))).toBe(true);
  guard.pointerDown(press());
  guard.pointerCancel();
  expect(guard.allowsClick(new MouseEvent('click', { detail: 1 }))).toBe(true);
});
