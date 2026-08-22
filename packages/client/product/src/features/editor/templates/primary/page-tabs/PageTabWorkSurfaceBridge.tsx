import {
  createContext,
  use,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefCallback,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import { AppShell, type WorkSurfaceTopExtension } from '@/shared/app-shell';
import { getClientHost } from '@/platform';
import {
  connectNativeToolbarGlass,
  type NativeToolbarGlassConnection,
} from '../toolbarGlass';
import {
  measurePageTabWorkSurfaceCutout,
  resolvePageTabWorkSurfaceCutout,
  type PageTabWorkSurfaceCutout,
} from './pageTabWorkSurfaceGeometry';

type GeometryListener = (geometry: WorkSurfaceTopExtension | null) => void;

const GEOMETRY_SETTLE_FRAMES = 12;
const FRAME_RESIZE_RECONCILE_MS = 80;

function sameGeometry(
  previous: WorkSurfaceTopExtension | null | undefined,
  next: WorkSurfaceTopExtension | null,
): boolean {
  if (previous === undefined) return false;
  if (previous === null || next === null) return previous === next;
  return (
    previous.frameWidth === next.frameWidth &&
    previous.frameHeight === next.frameHeight &&
    previous.left === next.left &&
    previous.width === next.width &&
    previous.height === next.height &&
    previous.shoulderRadius === next.shoulderRadius &&
    previous.topRadius === next.topRadius
  );
}

export function connectPageTabWorkSurfaceGeometry(
  candidate: HTMLElement,
  frame: HTMLElement,
  onChange: GeometryListener,
  onMeasure: () => void = () => undefined,
): () => void {
  if (typeof ResizeObserver === 'undefined') {
    onChange(null);
    return () => undefined;
  }

  let animationFrame = 0;
  let frameResizeReconcileTimer = 0;
  let settleFrames = 0;
  let candidateResizePending = false;
  let frameResizeActive = false;
  let scheduledMeasurement: 'frame' | 'full' | null = null;
  let cutout: PageTabWorkSurfaceCutout | null = null;
  let lastGeometry: WorkSurfaceTopExtension | null | undefined;
  const commit = (geometry: WorkSurfaceTopExtension | null) => {
    if (!sameGeometry(lastGeometry, geometry)) {
      lastGeometry = geometry;
      onChange(geometry);
    }
  };
  const scheduleAnimationFrame = () => {
    if (animationFrame) return;
    animationFrame = window.requestAnimationFrame(publishScheduled);
  };
  const publishFull = () => {
    const frameRect = frame.getBoundingClientRect();
    cutout = measurePageTabWorkSurfaceCutout(
      candidate.getBoundingClientRect(),
      frameRect,
    );
    commit(resolvePageTabWorkSurfaceCutout(cutout, frameRect));
    onMeasure();
    if (settleFrames > 0) {
      settleFrames -= 1;
      scheduledMeasurement = 'full';
      scheduleAnimationFrame();
    }
  };
  const publishScheduled = () => {
    animationFrame = 0;
    const measurement = scheduledMeasurement;
    scheduledMeasurement = null;
    if (measurement === 'full') {
      publishFull();
      return;
    }
    if (measurement === 'frame') {
      commit(
        resolvePageTabWorkSurfaceCutout(cutout, frame.getBoundingClientRect()),
      );
      onMeasure();
    }
  };
  const scheduleFull = (settle: boolean) => {
    // Some layout inputs (notably a late font swap) announce themselves before
    // their new metrics reach getBoundingClientRect(). Keep sampling briefly,
    // but only publish when a scalar actually changes, so React does no work on
    // the stable frames.
    settleFrames = settle ? GEOMETRY_SETTLE_FRAMES : 0;
    scheduledMeasurement = 'full';
    scheduleAnimationFrame();
  };
  const scheduleSettledFull = () => scheduleFull(true);
  const scheduleCandidate = () => {
    candidateResizePending = true;
    // ResizeObserver callbacks for the candidate and the frame are delivered
    // in the same rendering turn. Decide after both have had a chance to run,
    // regardless of which observer WebKit invokes first.
    queueMicrotask(() => {
      if (!candidateResizePending || frameResizeActive) return;
      candidateResizePending = false;
      scheduleFull(false);
    });
  };
  const scheduleFrame = () => {
    // A panel drag moves the frame's left edge, but the tab cutout stays fixed
    // in frame-local coordinates. Reuse it and read only the changing frame.
    frameResizeActive = true;
    settleFrames = 0;
    // A direct titlebar-layout mutation can arrive in the same rendering turn
    // as this resize. Its full measurement is authoritative: downgrading it to
    // the cached frame path would keep the blur at the pre-panel position.
    if (scheduledMeasurement !== 'full') scheduledMeasurement = 'frame';
    scheduleAnimationFrame();
    window.clearTimeout(frameResizeReconcileTimer);
    frameResizeReconcileTimer = window.setTimeout(() => {
      frameResizeActive = false;
      candidateResizePending = false;
      // A panel can move the tab relative to the frame without changing the
      // tab's dimensions, in which case its ResizeObserver never fires. Always
      // reconcile once after the frame settles; the hot resize path still uses
      // only the cached cutout and never reads the tab once per frame.
      scheduleFull(false);
    }, FRAME_RESIZE_RECONCILE_MS);
  };
  const candidateObserver = new ResizeObserver(scheduleCandidate);
  const frameObserver = new ResizeObserver(scheduleFrame);
  const strip = candidate.closest<HTMLElement>('[role="tablist"]');
  const titlebarLayout = candidate.closest<HTMLElement>(
    '[data-editor-canvas-titlebar]',
  )?.parentElement;
  const mutationObserver =
    strip && typeof MutationObserver !== 'undefined'
      ? new MutationObserver(scheduleSettledFull)
      : null;
  const layoutMutationObserver =
    titlebarLayout && typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => scheduleFull(false))
      : null;

  candidateObserver.observe(candidate);
  frameObserver.observe(frame);
  if (mutationObserver && strip) {
    mutationObserver.observe(strip, {
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden'],
      characterData: true,
      childList: true,
      subtree: true,
    });
  }
  // Opening or closing the left workspace inserts or removes a sibling of the
  // canvas titlebar. That moves the tab without resizing it, so neither the
  // candidate observer nor the strip observer sees the position change. Watch
  // only this direct child list: panel drag-resizes do not mutate it and keep
  // using the cached hot path above.
  if (layoutMutationObserver && titlebarLayout) {
    layoutMutationObserver.observe(titlebarLayout, { childList: true });
  }
  strip?.addEventListener('scroll', scheduleSettledFull);
  // A late web-font swap can move the whole tab strip without changing the
  // candidate's or frame's dimensions. ResizeObserver does not report pure
  // position changes, so the contour would otherwise keep the pre-font x
  // coordinate and leave the tab shadow and top-edge bands visibly split.
  document.fonts?.addEventListener('loadingdone', scheduleSettledFull);
  window.addEventListener('resize', scheduleSettledFull);
  // The first value cannot wait for rAF: changing the active page swaps the
  // candidate during React's commit, and a deferred first measurement leaves
  // one painted frame with the plain rectangular shadow crossing the tab
  // mouth. Measure the committed DOM synchronously, then keep the normal
  // settling window for late layout inputs.
  settleFrames = GEOMETRY_SETTLE_FRAMES;
  publishFull();

  return () => {
    candidateObserver.disconnect();
    frameObserver.disconnect();
    mutationObserver?.disconnect();
    layoutMutationObserver?.disconnect();
    strip?.removeEventListener('scroll', scheduleSettledFull);
    document.fonts?.removeEventListener('loadingdone', scheduleSettledFull);
    window.removeEventListener('resize', scheduleSettledFull);
    window.clearTimeout(frameResizeReconcileTimer);
    settleFrames = 0;
    candidateResizePending = false;
    frameResizeActive = false;
    scheduledMeasurement = null;
    if (animationFrame) window.cancelAnimationFrame(animationFrame);
  };
}

interface PageTabWorkSurfaceContextValue {
  canvasColor: string;
  setFrameElement: RefCallback<HTMLDivElement>;
  topExtension: WorkSurfaceTopExtension | null;
  registerCandidate(element: HTMLElement): void;
  unregisterCandidate(element: HTMLElement): void;
}

const PageTabWorkSurfaceContext =
  createContext<PageTabWorkSurfaceContextValue | null>(null);

interface PageTabWorkSurfaceBridgeProps {
  canvasColor: string;
  children: ReactNode;
}

export function PageTabWorkSurfaceBridge({
  canvasColor,
  children,
}: PageTabWorkSurfaceBridgeProps) {
  const candidateElementRef = useRef<HTMLElement | null>(null);
  const frameElementRef = useRef<HTMLDivElement | null>(null);
  const disconnectRef = useRef<(() => void) | null>(null);
  const disconnectNativeBlurRef = useRef<NativeToolbarGlassConnection | null>(
    null,
  );
  const [topExtension, setTopExtension] =
    useState<WorkSurfaceTopExtension | null>(null);

  const reconnect = useCallback(() => {
    disconnectRef.current?.();
    disconnectRef.current = null;
    disconnectNativeBlurRef.current?.();
    disconnectNativeBlurRef.current = null;
    setTopExtension(null);

    const candidate = candidateElementRef.current;
    const frame = frameElementRef.current;
    if (!candidate || !frame) return;

    const nativeGlass = getClientHost().toolbarGlass;
    if (nativeGlass) {
      disconnectNativeBlurRef.current = connectNativeToolbarGlass(
        candidate,
        nativeGlass,
      );
    }

    disconnectRef.current = connectPageTabWorkSurfaceGeometry(
      candidate,
      frame,
      setTopExtension,
      () => {
        // The contour is frame-local and can stay cached while a side panel
        // moves the whole surface. AppKit backing views use absolute window
        // coordinates, so refresh only their tiny marker rectangle on every
        // scheduled measurement without publishing React geometry again.
        disconnectNativeBlurRef.current?.refresh();
      },
    );
  }, []);

  const registerCandidate = useCallback(
    (element: HTMLElement) => {
      if (candidateElementRef.current === element) return;
      candidateElementRef.current = element;
      reconnect();
    },
    [reconnect],
  );
  const unregisterCandidate = useCallback(
    (element: HTMLElement) => {
      if (candidateElementRef.current !== element) return;
      candidateElementRef.current = null;
      reconnect();
    },
    [reconnect],
  );
  const setFrameElement = useCallback(
    (element: HTMLDivElement | null) => {
      if (frameElementRef.current === element) return;
      frameElementRef.current = element;
      reconnect();
    },
    [reconnect],
  );

  useMountEffect(() => () => {
    disconnectRef.current?.();
    disconnectNativeBlurRef.current?.();
  });

  const contextValue = useMemo(
    () => ({
      canvasColor,
      setFrameElement,
      topExtension,
      registerCandidate,
      unregisterCandidate,
    }),
    [
      canvasColor,
      registerCandidate,
      setFrameElement,
      topExtension,
      unregisterCandidate,
    ],
  );

  return (
    <PageTabWorkSurfaceContext value={contextValue}>
      {children}
    </PageTabWorkSurfaceContext>
  );
}

type PageTabConnectedWorkSurfaceFrameProps = Omit<
  ComponentProps<typeof AppShell.WorkSurfaceFrame>,
  'frameRef' | 'topExtension' | 'topExtensionColor'
>;

export function PageTabConnectedWorkSurfaceFrame(
  props: PageTabConnectedWorkSurfaceFrameProps,
) {
  const context = use(PageTabWorkSurfaceContext);
  if (!context) {
    throw new Error(
      'PageTabConnectedWorkSurfaceFrame must be used inside PageTabWorkSurfaceBridge',
    );
  }

  return (
    <AppShell.WorkSurfaceFrame
      {...props}
      frameRef={context.setFrameElement}
      topExtension={context.topExtension}
      topExtensionColor={context.canvasColor}
    />
  );
}

/**
 * The connected tab's live geometry, for chrome that has to OPEN UP for it.
 *
 * Separate from `usePageTabWorkSurfaceCandidate` because the question is a
 * different one: a tab asks whether IT is the candidate, while the titlebar
 * asks where the candidate IS so it can stop painting there. Both read the same
 * measurement, so the two answers cannot drift.
 */
export function usePageTabWorkSurfaceExtension(): {
  topExtension: WorkSurfaceTopExtension | null;
} {
  const context = use(PageTabWorkSurfaceContext);
  if (!context) {
    throw new Error(
      'usePageTabWorkSurfaceExtension must be used inside PageTabWorkSurfaceBridge',
    );
  }
  return { topExtension: context.topExtension };
}

export function usePageTabWorkSurfaceCandidate(candidate: boolean): {
  candidateRef: RefCallback<HTMLElement> | undefined;
  connected: boolean;
  canvasColor: string;
} {
  const context = use(PageTabWorkSurfaceContext);
  if (!context) {
    throw new Error(
      'usePageTabWorkSurfaceCandidate must be used inside PageTabWorkSurfaceBridge',
    );
  }
  const { canvasColor, topExtension, registerCandidate, unregisterCandidate } =
    context;
  const registeredElementRef = useRef<HTMLElement | null>(null);
  const handleCandidateRef = useCallback(
    (element: HTMLElement | null) => {
      const previous = registeredElementRef.current;
      if (previous && previous !== element) {
        unregisterCandidate(previous);
      }
      registeredElementRef.current = element;
      if (element) registerCandidate(element);
    },
    [registerCandidate, unregisterCandidate],
  );

  return {
    candidateRef: candidate ? handleCandidateRef : undefined,
    connected: candidate && topExtension !== null,
    canvasColor,
  };
}
