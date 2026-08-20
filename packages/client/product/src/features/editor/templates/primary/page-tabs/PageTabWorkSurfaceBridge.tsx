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
import { resolvePageTabWorkSurfaceExtension } from './pageTabWorkSurfaceGeometry';

type GeometryListener = (geometry: WorkSurfaceTopExtension | null) => void;

export function connectPageTabWorkSurfaceGeometry(
  candidate: HTMLElement,
  frame: HTMLElement,
  onChange: GeometryListener,
): () => void {
  if (typeof ResizeObserver === 'undefined') {
    onChange(null);
    return () => undefined;
  }

  let animationFrame = 0;
  const publish = () => {
    animationFrame = 0;
    onChange(
      resolvePageTabWorkSurfaceExtension(
        candidate.getBoundingClientRect(),
        frame.getBoundingClientRect(),
      ),
    );
  };
  const schedule = () => {
    if (animationFrame) return;
    animationFrame = window.requestAnimationFrame(publish);
  };
  const observer = new ResizeObserver(schedule);
  const strip = candidate.closest<HTMLElement>('[role="tablist"]');
  const mutationObserver =
    strip && typeof MutationObserver !== 'undefined'
      ? new MutationObserver(schedule)
      : null;

  observer.observe(candidate);
  observer.observe(frame);
  if (mutationObserver && strip) {
    mutationObserver.observe(strip, {
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden'],
      characterData: true,
      childList: true,
      subtree: true,
    });
  }
  strip?.addEventListener('scroll', schedule);
  window.addEventListener('resize', schedule);
  schedule();

  return () => {
    observer.disconnect();
    mutationObserver?.disconnect();
    strip?.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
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
  const [topExtension, setTopExtension] =
    useState<WorkSurfaceTopExtension | null>(null);

  const reconnect = useCallback(() => {
    disconnectRef.current?.();
    disconnectRef.current = null;
    setTopExtension(null);

    const candidate = candidateElementRef.current;
    const frame = frameElementRef.current;
    if (!candidate || !frame) return;

    disconnectRef.current = connectPageTabWorkSurfaceGeometry(
      candidate,
      frame,
      setTopExtension,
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

  useMountEffect(() => () => disconnectRef.current?.());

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
