import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Input } from '../../src/inputs/Input';
import { useScrub } from '../../src/inputs/Input/hooks/useScrub';

function Harness({ onCancel }: { onCancel: () => void }) {
  const scrub = useScrub({
    value: 10,
    onChange: vi.fn(),
    clamp: (value) => value,
    step: 1,
    onScrubCancel: onCancel,
  });
  return <button onPointerDown={scrub.startScrub}>drag</button>;
}

function InputHarness({
  value = 10,
  onChange,
}: {
  value?: number;
  onChange: (value: number) => void;
}) {
  return (
    <Input.Provider value={value} onChange={onChange} step={1}>
      <Input.Root>
        <Input.DragLabel>Width</Input.DragLabel>
        <Input.Value aria-label='Width value' />
      </Input.Root>
    </Input.Provider>
  );
}

describe('useScrub ownership', () => {
  beforeEach(() => {
    HTMLElement.prototype.requestPointerLock = vi.fn();
    Document.prototype.exitPointerLock = vi.fn();
  });
  afterEach(cleanup);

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
});
