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
  it('publishes resize and strip-scroll geometry, then removes its listeners', () => {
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
    frames.flush();

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ left: 260 }),
    );

    disconnect();
    strip.dispatchEvent(new Event('scroll'));

    expect(frames.pending()).toBe(0);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(ResizeObserverStub.instances[0]?.disconnect).toHaveBeenCalledOnce();
    expect(ResizeObserverStub.instances[1]?.disconnect).toHaveBeenCalledOnce();
  });

  it('reuses the tab cutout when only the work-surface frame resizes', () => {
    vi.useFakeTimers();
    const frames = installAnimationFrameQueue();
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    const strip = document.createElement('div');
    strip.setAttribute('role', 'tablist');
    const candidate = document.createElement('span');
    const frame = document.createElement('div');
    strip.append(candidate);
    document.body.append(strip, frame);

    const candidateRect = vi.fn(() =>
      DOMRect.fromRect({ x: 320, y: 0, width: 120, height: 42 }),
    );
    let frameWidth = 900;
    const frameRect = vi.fn(() =>
      DOMRect.fromRect({ x: 100, y: 42, width: frameWidth, height: 600 }),
    );
    candidate.getBoundingClientRect = candidateRect;
    frame.getBoundingClientRect = frameRect;
    const onChange = vi.fn();

    const disconnect = connectPageTabWorkSurfaceGeometry(
      candidate,
      frame,
      onChange,
    );
    for (let index = 0; index < 14; index += 1) frames.flush();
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
    frames.flush();

    // A real panel drag can make both observers fire in the same rendering
    // turn. The cached cutout still wins while the frame is moving.
    expect(candidateRect).not.toHaveBeenCalled();
    expect(frameRect).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(100);
    frames.flush();
    expect(candidateRect).toHaveBeenCalledOnce();

    disconnect();
    vi.useRealTimers();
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

  it('reconciles a tab position shift after a frame-only resize settles', () => {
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
    const candidateRect = vi.fn(() =>
      DOMRect.fromRect({ x: candidateLeft, y: 0, width: 120, height: 42 }),
    );
    const frameRect = vi.fn(() =>
      DOMRect.fromRect({ x: frameLeft, y: 42, width: 900, height: 600 }),
    );
    candidate.getBoundingClientRect = candidateRect;
    frame.getBoundingClientRect = frameRect;
    const onChange = vi.fn();

    const disconnect = connectPageTabWorkSurfaceGeometry(
      candidate,
      frame,
      onChange,
    );
    for (let index = 0; index < 14; index += 1) frames.flush();
    candidateRect.mockClear();
    frameRect.mockClear();

    // Opening a side panel moves both elements by different amounts without
    // changing the tab's dimensions, so only the frame observer fires.
    candidateLeft = 500;
    frameLeft = 320;
    const frameObserver = ResizeObserverStub.instances[1]!;
    frameObserver.callback([], frameObserver as unknown as ResizeObserver);
    frames.flush();

    expect(candidateRect).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ left: 220 }),
    );

    vi.advanceTimersByTime(100);
    frames.flush();

    expect(candidateRect).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ left: 180 }),
    );

    disconnect();
    vi.useRealTimers();
  });

  it('recomputes geometry when the tab strip moves the candidate', () => {
    const frames = installAnimationFrameQueue();
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    vi.stubGlobal('MutationObserver', MutationObserverStub);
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
    expect(MutationObserverStub.instances).toHaveLength(1);

    candidateLeft = 360;
    const mutationObserver = MutationObserverStub.instances[0]!;
    mutationObserver.callback([], mutationObserver);
    frames.flush();

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ left: 260 }),
    );

    disconnect();
    expect(mutationObserver.disconnect).toHaveBeenCalledOnce();
  });

  it('recomputes geometry when a loaded font shifts the tab without resizing it', () => {
    const frames = installAnimationFrameQueue();
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    const fonts = new EventTarget();
    const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: fonts,
    });

    try {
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

      // FontFaceSet announces completion before the browser necessarily applies
      // the new glyph metrics to the following layout frame.
      fonts.dispatchEvent(new Event('loadingdone'));
      frames.flush();
      candidateLeft = 360;
      frames.flush();

      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ left: 260 }),
      );

      disconnect();
      candidateLeft = 380;
      fonts.dispatchEvent(new Event('loadingdone'));

      expect(frames.pending()).toBe(0);
    } finally {
      if (originalFonts) {
        Object.defineProperty(document, 'fonts', originalFonts);
      } else {
        Reflect.deleteProperty(document, 'fonts');
      }
    }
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
        shadow='inset'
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

    // Connecting a new active tab must publish before the next paint; waiting
    // for rAF exposes one frame of the plain rectangular inset shadow across
    // the tab mouth while switching pages.
    expect(screen.getByTestId('candidate').dataset.connected).toBe('true');
    expect(screen.getByTestId('candidate').dataset.canvasColor).toBe('#f7f7f7');

    act(() => frames.flush());

    expect(screen.getByTestId('candidate').dataset.connected).toBe('true');
    // Connected: the rectangular inset shadow, which would cross the tab's
    // mouth, gives way to the card-and-tab outline.
    expect(
      screen
        .getByTestId('frame')
        .querySelector('[data-work-surface-frame-shadow]'),
    ).toBeNull();
    expect(
      screen
        .getByTestId('frame')
        .querySelector('[data-work-surface-frame-contour]'),
    ).toBeTruthy();

    rerender(<BridgeHarness showCandidate={false} />);

    expect(
      screen
        .getByTestId('frame')
        .querySelector('[data-work-surface-frame-contour]'),
    ).toBeNull();
    rect.mockRestore();
  });
});
