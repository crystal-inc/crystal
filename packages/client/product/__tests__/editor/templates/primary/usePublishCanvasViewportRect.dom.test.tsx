import { act, cleanup, render } from '@testing-library/react';
import {
  createRef,
  forwardRef,
  StrictMode,
  useImperativeHandle,
  type RefObject,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { usePublishCanvasViewportRect } from '@/features/editor/templates/primary/shell/usePublishCanvasViewportRect';

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];

  readonly disconnect = vi.fn();
  readonly observe = vi.fn();
  readonly unobserve = vi.fn();

  readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }

  publish(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

let measuredRect = new DOMRect(0, 0, 0, 0);

interface FixtureHandle {
  surfaceRef: RefObject<HTMLDivElement | null>;
}

interface FixtureProps {
  dockedLeadingInset?: number;
}

const Fixture = forwardRef<FixtureHandle, FixtureProps>(function Fixture(
  { dockedLeadingInset = 0 },
  fixtureRef,
) {
  const surfaceRef = usePublishCanvasViewportRect(dockedLeadingInset);
  useImperativeHandle(fixtureRef, () => ({ surfaceRef }), [surfaceRef]);

  return <div ref={surfaceRef} data-testid='surface' />;
});

beforeEach(() => {
  FakeResizeObserver.instances = [];
  measuredRect = new DOMRect(12, 18, 640, 480);
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => measuredRect,
  );
  useCanvasViewportSizeStore
    .getState()
    .setVisible(
      { x: 0, y: 0, width: 0, height: 0 },
      { x: 0, y: 0, width: 0, height: 0 },
    );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('usePublishCanvasViewportRect', () => {
  it('returns a stable surface ref and publishes its rect immediately', () => {
    const fixtureRef = createRef<FixtureHandle>();
    const view = render(<Fixture ref={fixtureRef} />);
    const initialSurfaceRef = fixtureRef.current?.surfaceRef;

    expect(initialSurfaceRef?.current).toBe(view.getByTestId('surface'));
    expect(useCanvasViewportSizeStore.getState().visible).toEqual({
      x: 12,
      y: 18,
      width: 640,
      height: 480,
    });
    expect(FakeResizeObserver.instances).toHaveLength(1);
    expect(FakeResizeObserver.instances[0]?.observe).toHaveBeenCalledWith(
      view.getByTestId('surface'),
    );

    view.rerender(<Fixture ref={fixtureRef} />);
    expect(fixtureRef.current?.surfaceRef).toBe(initialSurfaceRef);
    expect(fixtureRef.current?.surfaceRef.current).toBe(
      view.getByTestId('surface'),
    );
  });

  it('publishes ResizeObserver size changes and window-driven position changes', () => {
    render(<Fixture />);
    const observer = FakeResizeObserver.instances[0];

    measuredRect = new DOMRect(12, 18, 800, 600);
    act(() => observer?.publish());
    expect(useCanvasViewportSizeStore.getState().visible).toEqual({
      x: 12,
      y: 18,
      width: 800,
      height: 600,
    });

    measuredRect = new DOMRect(80, 42, 800, 600);
    act(() => window.dispatchEvent(new Event('resize')));
    expect(useCanvasViewportSizeStore.getState().visible).toEqual({
      x: 80,
      y: 42,
      width: 800,
      height: 600,
    });
  });

  it('gives a docked space back to the reserved rect, so it stays where the shell put the canvas', () => {
    const view = render(<Fixture />);

    expect(useCanvasViewportSizeStore.getState().reserved).toEqual({
      x: 12,
      y: 18,
      width: 640,
      height: 480,
    });

    // A space docking at the leading edge takes its width out of this frame,
    // so the measurement narrows and moves. Re-subscribing republishes on the
    // spot — the two halves of the answer can never be a frame apart.
    measuredRect = new DOMRect(432, 18, 220, 480);
    act(() => view.rerender(<Fixture dockedLeadingInset={420} />));

    expect(useCanvasViewportSizeStore.getState().visible).toEqual({
      x: 432,
      y: 18,
      width: 220,
      height: 480,
    });
    expect(useCanvasViewportSizeStore.getState().reserved).toEqual({
      x: 12,
      y: 18,
      width: 640,
      height: 480,
    });
  });

  it('disconnects, removes the resize listener, and clears the rect on teardown', () => {
    const removeEventListener = vi.spyOn(window, 'removeEventListener');
    const view = render(<Fixture />);
    const observer = FakeResizeObserver.instances[0];

    view.unmount();

    expect(observer?.disconnect).toHaveBeenCalledOnce();
    expect(removeEventListener).toHaveBeenCalledWith(
      'resize',
      expect.any(Function),
    );
    expect(useCanvasViewportSizeStore.getState().visible).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
  });

  it('does not retain StrictMode setup observers or resize listeners after unmount', () => {
    const view = render(
      <StrictMode>
        <Fixture />
      </StrictMode>,
    );

    expect(FakeResizeObserver.instances).toHaveLength(2);
    expect(FakeResizeObserver.instances[0]?.disconnect).toHaveBeenCalledOnce();
    expect(FakeResizeObserver.instances[1]?.disconnect).not.toHaveBeenCalled();

    view.unmount();

    expect(FakeResizeObserver.instances[1]?.disconnect).toHaveBeenCalledOnce();
    expect(useCanvasViewportSizeStore.getState().visible).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });

    measuredRect = new DOMRect(80, 42, 800, 600);
    act(() => window.dispatchEvent(new Event('resize')));
    expect(useCanvasViewportSizeStore.getState().visible).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
  });
});
