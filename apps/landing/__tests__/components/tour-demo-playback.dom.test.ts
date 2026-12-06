import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectTourDemo } from '../../src/components/tour-demo-playback';


afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('tour demos with the captured product UI', () => {

  it('waits for the snapshot, cancels timers on unmount and shows a static result with reduced motion', () => {
    vi.useFakeTimers();
    let reduced = false;
    const motion = {
      get matches() {
        return reduced;
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('matchMedia', () => motion);
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const phase = vi.fn();
    const disconnect = connectTourDemo(frame, 'autocomplete', phase);
    expect(phase).not.toHaveBeenCalled();
    frame.contentDocument!.body.innerHTML =
      '<div data-work-surface-frame></div>';
    frame.dispatchEvent(new Event('load'));
    expect(phase).toHaveBeenLastCalledWith(0);
    vi.advanceTimersByTime(2000);
    expect(phase).toHaveBeenLastCalledWith(2);
    disconnect();
    expect(vi.getTimerCount()).toBe(0);
    phase.mockClear();
    vi.advanceTimersByTime(20000);
    frame.dispatchEvent(new Event('load'));
    expect(phase).not.toHaveBeenCalled();
    reduced = true;
    const disconnectStatic = connectTourDemo(frame, 'agent', phase);
    expect(phase).toHaveBeenLastCalledWith(6);
    expect(vi.getTimerCount()).toBe(0);
    disconnectStatic();
  });
});
