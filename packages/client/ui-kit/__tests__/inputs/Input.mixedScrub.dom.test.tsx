/**
 * A MIXED field refuses the scrub gesture.
 *
 * `useScrub` captures the field's `value` at pointer-down and writes
 * `captured + accumulatedDelta` on every move. A mixed field displays no value,
 * so its consumer passes a fallback — the properties panel passes 0 — and the
 * first pointer move would write `0 + delta`, yanking every selected element to
 * the origin before sliding it. The user asked for a nudge and got a teleport.
 *
 * The panel's X field is mixed EXACTLY when its elements disagree, which is also
 * the only state in which the write rule matters, so this is the one reachable
 * way a scrub could act on a value nobody is looking at.
 *
 * `fireEvent` rather than `userEvent` here, deliberately and by the same licence
 * `useScrub.dom.test.tsx` takes: the gesture runs under pointer lock and reads
 * `movementX` off a native window `mousemove`, which `userEvent` does not model.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Input } from '../../src/inputs/Input';

function renderField(mixed: boolean, onChange: (v: number) => void) {
  render(
    <Input.Provider value={0} mixed={mixed} onChange={onChange}>
      <Input.Root>
        <Input.DragLabel>X</Input.DragLabel>
        <Input.Value aria-label='X' />
      </Input.Root>
    </Input.Provider>,
  );
  return screen.getByText('X', { selector: 'span' });
}

/** One pointer-down on the drag label, then one locked-pointer move. */
function scrubBy(label: HTMLElement, movementX: number) {
  fireEvent.pointerDown(label);
  fireEvent.mouseMove(window, { movementX });
}

describe('<Input mixed> scrub', () => {
  beforeEach(() => {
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
  });
  afterEach(cleanup);

  it('does not start, and writes nothing, while the field is mixed', () => {
    const commits: number[] = [];
    const label = renderField(true, (v) => commits.push(v));

    scrubBy(label, 20);

    // Not "wrote something harmless" — wrote NOTHING. The rejected behaviour is
    // a commit of 20, i.e. the 0 fallback plus the travel.
    expect(commits).toEqual([]);
    // The gesture never began, so it never took the pointer either.
    expect(HTMLElement.prototype.requestPointerLock).not.toHaveBeenCalled();
    // …and the label does not INVITE the drag it is about to refuse.
    expect(label.className).not.toContain('cursor-ew-resize');
  });

  it('still scrubs normally once the field is not mixed', () => {
    const commits: number[] = [];
    const label = renderField(false, (v) => commits.push(v));

    scrubBy(label, 20);

    // Same fixture, same gesture, one flag apart — so the case above is the
    // guard doing its work and not the harness failing to drive a scrub at all.
    // Three steps every four pixels: 20px is 15.
    expect(commits).toEqual([15]);
    expect(HTMLElement.prototype.requestPointerLock).toHaveBeenCalledTimes(1);
    // The affordance is back with the gesture, which is what makes its absence
    // above a statement about `mixed` rather than about this component.
    expect(label.className).toContain('cursor-ew-resize');
  });
});
