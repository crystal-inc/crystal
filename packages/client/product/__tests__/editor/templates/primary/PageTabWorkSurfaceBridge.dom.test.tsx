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
    expect(ResizeObserverStub.instances[0]?.observe).toHaveBeenCalledTimes(2);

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

    expect(screen.getByTestId('candidate').dataset.connected).toBe('false');
    expect(screen.getByTestId('candidate').dataset.canvasColor).toBe('#f7f7f7');

    act(() => frames.flush());

    expect(screen.getByTestId('candidate').dataset.connected).toBe('true');
    expect(
      screen
        .getByTestId('frame')
        .querySelector('[data-work-surface-frame-contour]'),
    ).toBeTruthy();
    expect(
      screen
        .getByTestId('frame')
        .querySelector<HTMLElement>('[data-work-surface-frame-top-seam]')?.style
        .backgroundColor,
    ).toBe('rgb(247, 247, 247)');

    rerender(<BridgeHarness showCandidate={false} />);

    expect(
      screen
        .getByTestId('frame')
        .querySelector('[data-work-surface-frame-contour]'),
    ).toBeNull();
    rect.mockRestore();
  });
});
