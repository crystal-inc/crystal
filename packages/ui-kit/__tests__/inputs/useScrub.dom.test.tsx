import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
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
});
