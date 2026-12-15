import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useZoomKeyboard } from '@/features/editor/core/hooks/useZoomKeyboard';
import {
  fitCanvas,
  fitSelection,
} from '@/features/editor/core/operations/viewport/zoomActions';

vi.mock(
  '@/features/editor/core/operations/viewport/zoomActions',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    fitCanvas: vi.fn(),
    fitSelection: vi.fn(),
  }),
);

function press(digit: '1' | '2', init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    // Shift turns the digit into its symbol on a US layout; the physical key
    // is what the shortcut names.
    key: digit === '1' ? '!' : '@',
    code: `Digit${digit}`,
    shiftKey: true,
    cancelable: true,
    ...init,
  });
  act(() => window.dispatchEvent(event));
  return event;
}

describe('useZoomKeyboard: fit shortcuts', () => {
  afterEach(() => {
    cleanup();
    vi.mocked(fitCanvas).mockClear();
    vi.mocked(fitSelection).mockClear();
  });

  it('Shift+1 zooms to fit everything and Shift+2 zooms to the selection', () => {
    renderHook(() => useZoomKeyboard());

    expect(press('1').defaultPrevented).toBe(true);
    expect(fitCanvas).toHaveBeenCalledTimes(1);
    expect(fitSelection).not.toHaveBeenCalled();

    expect(press('2').defaultPrevented).toBe(true);
    expect(fitSelection).toHaveBeenCalledTimes(1);
    expect(fitCanvas).toHaveBeenCalledTimes(1);
  });

  it('leaves bare digits and other modifier combinations alone', () => {
    renderHook(() => useZoomKeyboard());
    for (const init of [
      { shiftKey: false, key: '1' },
      { metaKey: true },
      { ctrlKey: true },
      { altKey: true },
    ]) {
      expect(press('1', init).defaultPrevented).toBe(false);
      expect(press('2', init).defaultPrevented).toBe(false);
    }
    expect(fitCanvas).not.toHaveBeenCalled();
    expect(fitSelection).not.toHaveBeenCalled();
  });
});
