import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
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
import { createToolsContent } from '@/features/editor/core/editor-space/toolsContent';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { usePublishCanvasViewportRect } from '@/features/editor/templates/primary/shell/usePublishCanvasViewportRect';
import {
  EditorSpaceProvider,
  useEditorSpace,
} from '@/features/editor/core/workspace/EditorSpaceContext';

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

type EditorSpace = NonNullable<ReturnType<typeof useEditorSpace>>;

/** Main's pane for a lone canvas: the measured work area, inset 6px all round. */
const nested = (x: number, y: number, width: number, height: number) => ({
  x: x + 6,
  y: y + 6,
  width: width - 12,
  height: height - 12,
});

function CaptureSpace({ onSpace }: { onSpace: (space: EditorSpace) => void }) {
  const space = useEditorSpace();
  if (space) onSpace(space);
  return null;
}

describe('usePublishCanvasViewportRect', () => {
  it.skipIf(!SPACES_ENABLED)(
    "publishes Main's NESTED pane while split, so the camera fits inside it",
    () => {
      const captured: { space: EditorSpace | null } = { space: null };
      render(
        <EditorSpaceProvider>
          <CaptureSpace onSpace={(space) => (captured.space = space)} />
          <Fixture />
        </EditorSpaceProvider>,
      );
      act(() => captured.space?.open(createToolsContent()));
      expect(captured.space?.sidePaneShown).toBe(true);

      // 640 × 480 work area, 6px margins: the panes share 640 - 18 = 622px and
      // Main takes its default two thirds of that, inset 6px on every side.
      const visible = useCanvasViewportSizeStore.getState().visible;
      expect(visible.x).toBe(18);
      expect(visible.y).toBe(24);
      expect(visible.width).toBeCloseTo((622 * 2) / 3, 9);
      expect(visible.height).toBe(468);

      // Alone again, Main is still nested — in the whole room.
      act(() => captured.space?.hide());
      expect(useCanvasViewportSizeStore.getState().visible).toEqual(
        nested(12, 18, 640, 480),
      );
    },
  );

  it('returns a stable surface ref and publishes its rect immediately', () => {
    const fixtureRef = createRef<FixtureHandle>();
    const view = render(<Fixture ref={fixtureRef} />);
    const initialSurfaceRef = fixtureRef.current?.surfaceRef;

    expect(initialSurfaceRef).toBeTypeOf('function');
    expect(useCanvasViewportSizeStore.getState().visible).toEqual(
      nested(12, 18, 640, 480),
    );
    expect(FakeResizeObserver.instances).toHaveLength(1);
    expect(FakeResizeObserver.instances[0]?.observe).toHaveBeenCalledWith(
      view.getByTestId('surface'),
    );

    view.rerender(<Fixture ref={fixtureRef} />);
    expect(fixtureRef.current?.surfaceRef).toBe(initialSurfaceRef);
  });

  it('publishes ResizeObserver size changes and window-driven position changes', () => {
    render(<Fixture />);
    const observer = FakeResizeObserver.instances[0];

    measuredRect = new DOMRect(12, 18, 800, 600);
    act(() => observer?.publish());
    expect(useCanvasViewportSizeStore.getState().visible).toEqual(
      nested(12, 18, 800, 600),
    );

    measuredRect = new DOMRect(80, 42, 800, 600);
    act(() => window.dispatchEvent(new Event('resize')));
    expect(useCanvasViewportSizeStore.getState().visible).toEqual(
      nested(80, 42, 800, 600),
    );
  });

  it('gives a docked space back to the reserved rect, so it stays where the shell put the canvas', () => {
    const view = render(<Fixture />);

    expect(useCanvasViewportSizeStore.getState().reserved).toEqual(
      nested(12, 18, 640, 480),
    );

    // A space docking at the leading edge takes its width out of this frame,
    // so the measurement narrows and moves. Re-subscribing republishes on the
    // spot — the two halves of the answer can never be a frame apart.
    measuredRect = new DOMRect(432, 18, 220, 480);
    act(() => view.rerender(<Fixture dockedLeadingInset={420} />));

    expect(useCanvasViewportSizeStore.getState().visible).toEqual(
      nested(432, 18, 220, 480),
    );
    // The reserved rect starts where the docked space does, so it widens
    // Main's pane leftwards by exactly the space's width.
    expect(useCanvasViewportSizeStore.getState().reserved).toEqual({
      x: 438 - 420,
      y: 24,
      width: 208 + 420,
      height: 468,
    });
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
      expect(useCanvasViewportSizeStore.getState().reserved).toEqual({
        x: 18,
        y: 24,
        width: 628,
        height: 468,
      });
    }
    expect(FakeResizeObserver.instances).toHaveLength(1);
    expect(fixtureRef.current?.surfaceRef).toBe(surfaceRef);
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
