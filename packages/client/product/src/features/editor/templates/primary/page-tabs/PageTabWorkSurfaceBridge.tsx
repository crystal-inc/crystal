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
import { WORK_SURFACE_CORNER_RADIUS } from '@/shared/app-shell/metrics';
import {
  measurePageTabWorkSurfaceCutout,
  resolvePageTabWorkSurfaceCutout,
  type PageTabWorkSurfaceCutout,
} from './pageTabWorkSurfaceGeometry';

type GeometryListener = (geometry: WorkSurfaceTopExtension | null) => void;

const GEOMETRY_SETTLE_FRAMES = 12;
const FRAME_RESIZE_RECONCILE_MS = 80;
const TAB_STRIP_EDGE_FADE = 16;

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
    previous.topRadius === next.topRadius &&
    previous.viewport?.left === next.viewport?.left &&
    previous.viewport?.right === next.viewport?.right &&
    previous.viewport?.fadeLeft === next.viewport?.fadeLeft &&
    previous.viewport?.fadeRight === next.viewport?.fadeRight
  );
}

export function connectPageTabWorkSurfaceGeometry(
  candidate: HTMLElement,
  frame: HTMLElement,
  onChange: GeometryListener,
  onMeasure: () => void = () => undefined,
  /** The frame's outer corner radius — the corner the tab has to clear. */
  frameCornerRadius: number = WORK_SURFACE_CORNER_RADIUS,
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
  const strip = candidate.closest<HTMLElement>('[role="tablist"]');
  const resolveProjectedCutout = (frameRect: DOMRect) => {
    const viewport = strip?.getBoundingClientRect();
    const overflowWidth = strip
      ? Math.max(0, strip.scrollWidth - strip.clientWidth)
      : 0;
    strip?.toggleAttribute('data-tabs-overflowing', overflowWidth > 0);
    const fadeLeft =
      strip && viewport
        ? Math.min(
            TAB_STRIP_EDGE_FADE,
            viewport.width / 2,
            Math.max(0, strip.scrollLeft),
          )
        : 0;
    const fadeRight =
      strip && viewport
        ? Math.min(
            TAB_STRIP_EDGE_FADE,
            viewport.width / 2,
            Math.max(0, overflowWidth - strip.scrollLeft),
          )
        : 0;
    // One measurement owns both the DOM mask and the separately drawn shadow.
    // Write only changes so the chrome mutation observer settles immediately.
    for (const [property, value] of [
      ['--tab-strip-fade-left', fadeLeft + 'px'],
      ['--tab-strip-fade-right', fadeRight + 'px'],
    ]) {
      if (strip && strip.style.getPropertyValue(property) !== value)
        strip.style.setProperty(property, value);
    }
    return resolvePageTabWorkSurfaceCutout(
      cutout,
      frameRect,
      frameCornerRadius,
      viewport
        ? {
            left: viewport.left - frameRect.left,
            width: viewport.width,
            fadeLeft,
            fadeRight,
          }
        : undefined,
    );
  };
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
    commit(resolveProjectedCutout(frameRect));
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
      commit(resolveProjectedCutout(frame.getBoundingClientRect()));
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
    // in frame-local coordinates. Reuse it and recheck the visible strip bounds.
    frameResizeActive = true;
    settleFrames = 0;
    scheduledMeasurement = 'frame';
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
  // Workspace/project crumbs are preceding siblings of the strip. Loading or
  // renaming them can move the tab without resizing it or the frame, so observe
  // the row that owns those layout inputs. The decorative titlebar surface is
  // outside this row, keeping geometry publication out of this observation.
  const layoutRoot =
    candidate.closest<HTMLElement>('[data-editor-canvas-titlebar]') ?? strip;
  const mutationObserver =
    layoutRoot && typeof MutationObserver !== 'undefined'
      ? new MutationObserver(scheduleSettledFull)
      : null;

  candidateObserver.observe(candidate);
  if (strip) candidateObserver.observe(strip);
  frameObserver.observe(frame);
  if (mutationObserver && layoutRoot) {
    mutationObserver.observe(layoutRoot, {
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden'],
      characterData: true,
      childList: true,
      subtree: true,
    });
    // Root-level layout inputs move the whole row without resizing the tab:
    // the host hiding the window controls (full screen) zeroes the titlebar's
    // leading reserve through a root class, and it lands after the window's
    // resize event has already been measured.
    mutationObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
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
    strip?.style.removeProperty('--tab-strip-fade-left');
    strip?.style.removeProperty('--tab-strip-fade-right');
    strip?.removeAttribute('data-tabs-overflowing');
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
  frameCornerRadius: number;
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
  /**
   * The connected frame's outer corner radius. The tab has to clear the
   * corner the frame actually draws, and the frame draws this one.
   */
  frameCornerRadius?: number;
}

export function PageTabWorkSurfaceBridge({
  canvasColor,
  children,
  frameCornerRadius = WORK_SURFACE_CORNER_RADIUS,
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
      // Measured against the corner the frame actually draws, so the answer
      // needs no second pass when that corner is not the standard one.
      frameCornerRadius,
    );
  }, [frameCornerRadius]);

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
      frameCornerRadius,
      setFrameElement,
      topExtension,
      registerCandidate,
      unregisterCandidate,
    }),
    [
      canvasColor,
      frameCornerRadius,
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
  'cornerRadius' | 'frameRef' | 'topExtension'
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
      cornerRadius={context.frameCornerRadius}
      frameRef={context.setFrameElement}
      topExtension={context.topExtension}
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
