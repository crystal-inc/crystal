import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';

/**
 * The canvas session of the focused view, or `null`. Devtools live outside the
 * editor providers, so they borrow the focused view's published capability.
 */
export function focusedCanvasSession(): CanvasSession | null {
  const owner = mainCanvasSession.read();
  if (!owner) return null;
  const viewId = owner.space.getFocusedViewId();
  const session =
    viewId === null
      ? owner.session
      : owner.space.getView(viewId)?.canvasSession?.();
  return session && session.binding.isCurrent() ? session : null;
}
