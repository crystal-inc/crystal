import { useCallback, useEffect, useRef } from 'react';
import { useMountEffect, useWindowEvent } from '@repo/shared/react';

export interface PointerOwnershipOptions {
  readonly onStart?: () => void;
  readonly onUpdate?: (event: React.PointerEvent<HTMLElement>) => void;
  readonly onCommit?: () => void;
  readonly onCancel?: () => void;
  readonly updateOnStart?: boolean;
}

/** One-pointer lifecycle shared by every draggable color surface. */
export function usePointerOwnership(options: PointerOwnershipOptions) {
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });
  const pointerId = useRef<number | null>(null);
  const captureTarget = useRef<HTMLElement | null>(null);

  const release = useCallback((commit: boolean) => {
    const id = pointerId.current;
    if (id === null) return;
    const target = captureTarget.current;
    pointerId.current = null;
    captureTarget.current = null;
    if (
      target &&
      typeof target.hasPointerCapture === 'function' &&
      typeof target.releasePointerCapture === 'function' &&
      target.hasPointerCapture(id)
    ) {
      target.releasePointerCapture(id);
    }
    if (commit) optionsRef.current.onCommit?.();
    else optionsRef.current.onCancel?.();
  }, []);

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (pointerId.current !== null) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.focus({ preventScroll: true });
      pointerId.current = event.pointerId;
      captureTarget.current = event.currentTarget;
      if (typeof event.currentTarget.setPointerCapture === 'function') {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      optionsRef.current.onStart?.();
      if (optionsRef.current.updateOnStart !== false)
        optionsRef.current.onUpdate?.(event);
    },
    [],
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerId !== pointerId.current) return;
      optionsRef.current.onUpdate?.(event);
    },
    [],
  );

  const onPointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerId !== pointerId.current) return;
      release(true);
    },
    [release],
  );

  const onPointerCancel = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerId !== pointerId.current) return;
      release(false);
    },
    [release],
  );

  const cancel = useCallback(() => release(false), [release]);
  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || pointerId.current === null) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    },
    [cancel],
  );

  useWindowEvent('keydown', onKeyDown);
  useMountEffect(() => cancel);

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture: onPointerCancel,
  };
}
