import { useRef, type ReactNode } from 'react';
import {
  useCanvasAnchor,
  type CanvasAnchorTarget,
  type CanvasAnchorPosition,
} from '@/features/editor/core/hooks/useCanvasAnchor';

interface CanvasAnchorProps {
  /** What to anchor to — a scene node (by id, not selection) or raw world coords. */
  target: CanvasAnchorTarget;
  /** The open positioner — receives geometry + the host element, does anything. */
  position: CanvasAnchorPosition;
  children: ReactNode;
}

/**
 * Declarative wrapper over {@link useCanvasAnchor}. Renders an absolutely-
 * positioned host whose transform + visibility are driven IMPERATIVELY by the
 * hook (no per-frame re-render on pan/zoom). Mount it inside the canvas overlay
 * area (`EditorCanvasRoot`) so the host's absolute origin matches the canvas
 * (0,0) — the same origin `worldToScreen` produces.
 *
 * Deliberately knows nothing about selection, AI mode, or what it wraps. The
 * consumer owns all policy, including how `position` maps geometry to a
 * transform (fixed screen size vs scale-with-zoom vs custom).
 */
export function CanvasAnchor({ target, position, children }: CanvasAnchorProps) {
  const ref = useRef<HTMLDivElement>(null);
  useCanvasAnchor(ref, target, position);

  // No `visibility` in this style on purpose — the hook owns it imperatively
  // (reveals on the first pre-paint pass, hides when the target is gone), so
  // React never fights it on re-render.
  return (
    <div ref={ref} style={{ position: 'absolute', top: 0, left: 0, transformOrigin: '0 0' }}>
      {children}
    </div>
  );
}
