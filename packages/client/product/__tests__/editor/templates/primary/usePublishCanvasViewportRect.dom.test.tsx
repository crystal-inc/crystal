import { act, cleanup, render } from '@testing-library/react';
import {
  createRef,
  StrictMode,
  useImperativeHandle,
  type Ref,
  type RefCallback,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { motionValue, type MotionValue } from 'framer-motion';
import { WORK_SURFACE_HEADER_HEIGHT } from '@/shared/app-shell/metrics';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useEditorChromeStore } from '@/features/editor/core/stores/editorChrome';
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
  surfaceRef: RefCallback<HTMLDivElement>;
}

interface FixtureProps {
  dockedLeadingInset?: number | MotionValue<number>;
  ref?: Ref<FixtureHandle>;
}

function Fixture({ dockedLeadingInset = 0, ref }: FixtureProps) {
  const surfaceRef = usePublishCanvasViewportRect(dockedLeadingInset);
  useImperativeHandle(ref, () => ({ surfaceRef }), [surfaceRef]);

  return <div ref={surfaceRef} data-testid='surface' />;
}

beforeEach(() => {
  useEditorChromeStore.getState().update({ headerOpen: true });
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

/** Main's canvas: the measured work area below the page header. */
const belowHeader = (x: number, y: number, width: number, height: number) => ({
  x,
  y: y + WORK_SURFACE_HEADER_HEIGHT,
  width,
  height: height - WORK_SURFACE_HEADER_HEIGHT,
});

describe('usePublishCanvasViewportRect', () => {
  it('publishes the surface immediately and through resize until teardown', () => {
    const removeEventListener = vi.spyOn(window, 'removeEventListener');
    const fixtureRef = createRef<FixtureHandle>();
    const view = render(<Fixture ref={fixtureRef} />);
    const initialSurfaceRef = fixtureRef.current?.surfaceRef;

    expect(initialSurfaceRef).toBeTypeOf('function');
    expect(useCanvasViewportSizeStore.getState().visible).toEqual(
      belowHeader(12, 18, 640, 480),
    );
    expect(FakeResizeObserver.instances).toHaveLength(1);
    expect(FakeResizeObserver.instances[0]?.observe).toHaveBeenCalledWith(
      view.getByTestId('surface'),
    );

    view.rerender(<Fixture ref={fixtureRef} />);
    expect(fixtureRef.current?.surfaceRef).toBe(initialSurfaceRef);
    const observer = FakeResizeObserver.instances[0]!;

    measuredRect = new DOMRect(12, 18, 800, 600);
    act(() => observer.publish());
    expect(useCanvasViewportSizeStore.getState().visible).toEqual(
      belowHeader(12, 18, 800, 600),
    );

    measuredRect = new DOMRect(80, 42, 800, 600);
    act(() => window.dispatchEvent(new Event('resize')));
    expect(useCanvasViewportSizeStore.getState().visible).toEqual(
      belowHeader(80, 42, 800, 600),
    );

    view.unmount();

    expect(observer.disconnect).toHaveBeenCalledOnce();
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

  it('gives a docked space back to the reserved rect, so it stays where the shell put the canvas', () => {
    const view = render(<Fixture />);

    expect(useCanvasViewportSizeStore.getState().reserved).toEqual(
      belowHeader(12, 18, 640, 480),
    );

    // A space docking at the leading edge takes its width out of this frame,
    // so the measurement narrows and moves. Re-subscribing republishes on the
    // spot: the two halves of the answer can never be a frame apart.
    measuredRect = new DOMRect(432, 18, 220, 480);
    act(() => view.rerender(<Fixture dockedLeadingInset={420} />));

    expect(useCanvasViewportSizeStore.getState().visible).toEqual(
      belowHeader(432, 18, 220, 480),
    );
    // The reserved rect starts where the docked space does, so it widens
    // Main's pane leftwards by exactly the space's width.
    expect(useCanvasViewportSizeStore.getState().reserved).toEqual(
      belowHeader(432 - 420, 18, 220 + 420, 480),
    );
  });

  it('keeps the reserved camera rect stable while a docked panel animates', () => {
    const leadingInset = motionValue(0);
    const fixtureRef = createRef<FixtureHandle>();
    render(<Fixture ref={fixtureRef} dockedLeadingInset={leadingInset} />);
    const surfaceRef = fixtureRef.current?.surfaceRef;
    const observer = FakeResizeObserver.instances[0];

    for (const [inset, x, width] of [
      [120, 132, 520],
      [280, 292, 360],
      [420, 432, 220],
    ]) {
      act(() => {
        leadingInset.set(inset);
        measuredRect = new DOMRect(x, 18, width, 480);
        observer?.publish();
      });
      expect(useCanvasViewportSizeStore.getState().reserved).toEqual(
        belowHeader(12, 18, 640, 480),
      );
    }
    expect(FakeResizeObserver.instances).toHaveLength(1);
    expect(fixtureRef.current?.surfaceRef).toBe(surfaceRef);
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
