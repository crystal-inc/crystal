import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PageTabConnectedWorkSurfaceFrame,
  PageTabWorkSurfaceBridge,
  connectPageTabWorkSurfaceGeometry,
  usePageTabWorkSurfaceCandidate,
} from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';

interface AnimationFrameQueue {
  flush(): void;
  pending(): number;
}

function installAnimationFrameQueue(): AnimationFrameQueue {
  let id = 0;
  const callbacks = new Map<number, FrameRequestCallback>();

  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const nextId = ++id;
    callbacks.set(nextId, callback);
    return nextId;
  });
  vi.stubGlobal('cancelAnimationFrame', (frameId: number) => {
    callbacks.delete(frameId);
  });

  return {
    flush() {
      const pending = Array.from(callbacks.values());
      callbacks.clear();
      for (const callback of pending) callback(0);
    },
    pending: () => callbacks.size,
  };
}

class ResizeObserverStub {
  static instances: ResizeObserverStub[] = [];
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();
  readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    ResizeObserverStub.instances.push(this);
  }

  unobserve() {}
}

class MutationObserverStub {
  static instances: MutationObserverStub[] = [];
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();
  readonly callback: MutationCallback;

  constructor(callback: MutationCallback) {
    this.callback = callback;
    MutationObserverStub.instances.push(this);
  }

  takeRecords(): MutationRecord[] {
    return [];
  }
}

afterEach(() => {
  cleanup();
  ResizeObserverStub.instances = [];
  MutationObserverStub.instances = [];
  vi.unstubAllGlobals();
});

describe('connectPageTabWorkSurfaceGeometry', () => {
  it('updates for scroll, strip mutation and late font layout, then releases the geometry listeners', () => {
    const frames = installAnimationFrameQueue();
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    vi.stubGlobal('MutationObserver', MutationObserverStub);
    const fonts = new EventTarget();
    const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: fonts,
    });
    const strip = document.createElement('div');
    strip.setAttribute('role', 'tablist');
    const candidate = document.createElement('span');
    const frame = document.createElement('div');
    strip.append(candidate);
    document.body.append(strip, frame);

    let candidateLeft = 320;
    candidate.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: candidateLeft, y: 0, width: 120, height: 42 });
    frame.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: 100, y: 42, width: 900, height: 600 });
    const onChange = vi.fn();
    let disconnect: (() => void) | undefined;

    function settle() {
      for (let index = 0; index < 14; index += 1) frames.flush();
      expect(frames.pending()).toBe(0);
    }

    try {
      disconnect = connectPageTabWorkSurfaceGeometry(
        candidate,
        frame,
        onChange,
      );
      settle();

      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ left: 220, width: 120, height: 36 }),
      );
      expect(ResizeObserverStub.instances).toHaveLength(2);
      expect(ResizeObserverStub.instances[0]?.observe.mock.calls).toEqual([
        [candidate],
        [strip],
      ]);
      expect(
        ResizeObserverStub.instances[1]?.observe,
      ).toHaveBeenCalledExactlyOnceWith(frame);

      candidateLeft = 360;
      strip.dispatchEvent(new Event('scroll'));
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ left: 260 }),
      );
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(frames.pending()).toBe(0);

      expect(MutationObserverStub.instances).toHaveLength(1);
      const mutationObserver = MutationObserverStub.instances[0]!;
      candidateLeft = 390;
      mutationObserver.callback([], mutationObserver);
      settle();
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ left: 290 }),
      );

      // The FontFaceSet signal precedes application of the new glyph metrics.
      fonts.dispatchEvent(new Event('loadingdone'));
      frames.flush();
      expect(onChange).toHaveBeenCalledTimes(3);
      candidateLeft = 440;
      frames.flush();
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ left: 340 }),
      );

      disconnect();
      disconnect = undefined;
      candidateLeft = 460;
      strip.dispatchEvent(new Event('scroll'));
      fonts.dispatchEvent(new Event('loadingdone'));

      expect(frames.pending()).toBe(0);
      expect(onChange).toHaveBeenCalledTimes(4);
      expect(ResizeObserverStub.instances[0]?.disconnect).toHaveBeenCalledOnce();
      expect(ResizeObserverStub.instances[1]?.disconnect).toHaveBeenCalledOnce();
      expect(mutationObserver.disconnect).toHaveBeenCalledOnce();
    } finally {
      disconnect?.();
      strip.remove();
      frame.remove();
      if (originalFonts) {
        Object.defineProperty(document, 'fonts', originalFonts);
      } else {
        Reflect.deleteProperty(document, 'fonts');
      }
    }
  });

  it('reuses the cutout through frame-only and overlapping resize signals and reconciles the final tab position', async () => {
    vi.useFakeTimers();
    const frames = installAnimationFrameQueue();
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    const strip = document.createElement('div');
    strip.setAttribute('role', 'tablist');
    const candidate = document.createElement('span');
    const frame = document.createElement('div');
    strip.append(candidate);
    document.body.append(strip, frame);

    let candidateLeft = 320;
    let frameLeft = 100;
    let frameWidth = 900;
    const candidateRect = vi.fn(() =>
      DOMRect.fromRect({ x: candidateLeft, y: 0, width: 120, height: 42 }),
    );
    const frameRect = vi.fn(() =>
      DOMRect.fromRect({ x: frameLeft, y: 42, width: frameWidth, height: 600 }),
    );
    candidate.getBoundingClientRect = candidateRect;
    frame.getBoundingClientRect = frameRect;

    const onChange = vi.fn();
    let disconnect: (() => void) | undefined;
    try {
      disconnect = connectPageTabWorkSurfaceGeometry(
        candidate,
        frame,
        onChange,
      );
      for (let index = 0; index < 14; index += 1) frames.flush();
      expect(frames.pending()).toBe(0);
      candidateRect.mockClear();
      frameRect.mockClear();

      frameWidth = 840;
      const frameObserver = ResizeObserverStub.instances[1]!;
      frameObserver.callback([], frameObserver as unknown as ResizeObserver);
      frames.flush();

      expect(candidateRect).not.toHaveBeenCalled();
      expect(frameRect).toHaveBeenCalledOnce();
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ frameWidth: 840, left: 220, width: 120 }),
      );

      candidateRect.mockClear();
      frameRect.mockClear();
      frameWidth = 800;
      const candidateObserver = ResizeObserverStub.instances[0]!;
      candidateObserver.callback(
        [],
        candidateObserver as unknown as ResizeObserver,
      );
      frameObserver.callback([], frameObserver as unknown as ResizeObserver);
      // The two observers deliver in one turn, prior to the candidate microtask.
      await Promise.resolve();
      frames.flush();

      expect(candidateRect).not.toHaveBeenCalled();
      expect(frameRect).toHaveBeenCalledOnce();
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ frameWidth: 800, left: 220, width: 120 }),
      );

      vi.advanceTimersByTime(100);
      frames.flush();
      expect(candidateRect).toHaveBeenCalledOnce();
      expect(frames.pending()).toBe(0);

      // The tab's position changes without a candidate ResizeObserver signal.
      candidateLeft = 500;
      frameLeft = 320;
      candidateRect.mockClear();
      onChange.mockClear();
      frameObserver.callback([], frameObserver as unknown as ResizeObserver);
      frames.flush();

      expect(candidateRect).not.toHaveBeenCalled();
      expect(onChange).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ frameWidth: 800, left: 220, width: 120 }),
      );

      vi.advanceTimersByTime(100);
      frames.flush();

      expect(candidateRect).toHaveBeenCalledOnce();
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ frameWidth: 800, left: 180, width: 120 }),
      );
    } finally {
      disconnect?.();
      strip.remove();
      frame.remove();
      vi.useRealTimers();
    }
  });

  it('reports an absolute-position measurement when cached contour geometry is unchanged', () => {
    vi.useFakeTimers();
    const frames = installAnimationFrameQueue();
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    const strip = document.createElement('div');
    strip.setAttribute('role', 'tablist');
    const candidate = document.createElement('span');
    const frame = document.createElement('div');
    strip.append(candidate);
    document.body.append(strip, frame);

    let candidateLeft = 320;
    let frameLeft = 100;
    // The viewport translates with the frame and candidate. Its frame-local
    // clipping interval is therefore unchanged along with the tab contour.
    strip.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: frameLeft, y: 0, width: 900, height: 42 });
    candidate.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: candidateLeft, y: 0, width: 120, height: 42 });
    frame.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: frameLeft, y: 42, width: 900, height: 600 });
    const onChange = vi.fn();
    const onMeasure = vi.fn();

    const disconnect = connectPageTabWorkSurfaceGeometry(
      candidate,
      frame,
      onChange,
      onMeasure,
    );
    for (let index = 0; index < 14; index += 1) frames.flush();
    onChange.mockClear();
    onMeasure.mockClear();

    // Both elements move by the same amount, so the frame-local cutout is
    // still valid. Native backing views nevertheless need their new absolute
    // screen position even though React geometry must remain untouched.
    candidateLeft = 400;
    frameLeft = 180;
    const frameObserver = ResizeObserverStub.instances[1]!;
    frameObserver.callback([], frameObserver as unknown as ResizeObserver);
    frames.flush();

    expect(onChange).not.toHaveBeenCalled();
    expect(onMeasure).toHaveBeenCalledOnce();

    disconnect();
    vi.useRealTimers();
  });

  it('recomputes geometry when a root class shifts the tab without resizing it', async () => {
    const frames = installAnimationFrameQueue();
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    const strip = document.createElement('div');
    strip.setAttribute('role', 'tablist');
    const candidate = document.createElement('span');
    const frame = document.createElement('div');
    strip.append(candidate);
    document.body.append(strip, frame);

    let candidateLeft = 320;
    candidate.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: candidateLeft, y: 0, width: 120, height: 42 });
    frame.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: 100, y: 42, width: 900, height: 600 });
    const onChange = vi.fn();

    const disconnect = connectPageTabWorkSurfaceGeometry(
      candidate,
      frame,
      onChange,
    );
    frames.flush();
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ left: 220 }),
    );

    // Let the initial settling window run out — including the strip's own
    // style writes, whose mutation records arrive a microtask later — so only
    // a new signal measures.
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 20; i++) frames.flush();
      await Promise.resolve();
    }
    expect(frames.pending()).toBe(0);

    // The host hides the window controls (leaving full screen reverses it):
    // a root class moves the whole titlebar row, outside the row's own subtree,
    // after the window's resize event has already been measured.
    candidateLeft = 243;
    document.documentElement.classList.add('window-controls-hidden');
    await Promise.resolve();
    frames.flush();

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ left: 143 }),
    );

    disconnect();
    document.documentElement.classList.remove('window-controls-hidden');
    await Promise.resolve();
    expect(frames.pending()).toBe(0);
  });
});

function Candidate() {
  const { candidateRef, connected, canvasColor } =
    usePageTabWorkSurfaceCandidate(true);

  return (
    <div
      ref={candidateRef}
      data-testid='candidate'
      data-connected={connected}
      data-canvas-color={canvasColor}
    />
  );
}

function BridgeHarness({ showCandidate }: { showCandidate: boolean }) {
  return (
    <PageTabWorkSurfaceBridge canvasColor='#f7f7f7'>
      <PageTabConnectedWorkSurfaceFrame
        data-testid='frame'
        leftInset={6}
      />
      {showCandidate ? <Candidate /> : null}
    </PageTabWorkSurfaceBridge>
  );
}

describe('PageTabWorkSurfaceBridge', () => {
  it('connects the registered candidate and clears it on unmount', () => {
    const frames = installAnimationFrameQueue();
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.dataset.testid === 'frame') {
          return DOMRect.fromRect({ x: 100, y: 42, width: 900, height: 600 });
        }
        if (this.dataset.testid === 'candidate') {
          return DOMRect.fromRect({ x: 320, y: 0, width: 120, height: 42 });
        }
        return DOMRect.fromRect();
      });

    const { rerender } = render(<BridgeHarness showCandidate />);

    expect(screen.getByTestId('candidate').dataset.connected).toBe('true');
    expect(screen.getByTestId('candidate').dataset.canvasColor).toBe('#f7f7f7');

    act(() => frames.flush());

    const shadow = screen
      .getByTestId('frame')
      .querySelector<HTMLElement>('[data-work-surface-frame-shadow]');
    expect(shadow?.style.boxShadow).toBe('var(--app-contour-shadow)');

    rerender(<BridgeHarness showCandidate={false} />);

    expect(screen.queryByTestId('candidate')).toBeNull();
    expect(shadow?.isConnected).toBe(true);
    rect.mockRestore();
  });
});
