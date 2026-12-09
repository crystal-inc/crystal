import { useState, useSyncExternalStore } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useViewport } from '@/features/editor/core/hooks/useViewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { captionAnchor } from '../preview/captionAnchor';
import { installCanvasAutocomplete } from './installAutocomplete';
import type { SessionSnapshot } from './session';

const INITIAL: SessionSnapshot = {
  status: 'idle',
  suggestion: null,
  lastRejection: null,
};
const subscribeNone = () => () => {};
const initialSnapshot = () => INITIAL;
/** CSS px between the ghost's bottom edge and the caption. */
const CAPTION_GAP = 6;

/**
 * Mounts the autocomplete runtime for `doc` and reads its state. The caption position is in
 * canvas-surface px, and null while the ghost's anchor sits outside the canvas the chrome leaves
 * visible — a caption hanging over a panel would point at nothing.
 */
export function useCanvasAutocomplete(doc: WorkspaceDoc): {
  state: SessionSnapshot;
  caption: { left: number; top: number } | null;
} {
  const [runtime, setRuntime] = useState<ReturnType<
    typeof installCanvasAutocomplete
  > | null>(null);
  useMountEffect(() => {
    const mounted = installCanvasAutocomplete(doc);
    setRuntime(mounted);
    return mounted.dispose;
  });
  const state = useSyncExternalStore(
    runtime?.session.subscribe ?? subscribeNone,
    runtime?.session.getSnapshot ?? initialSnapshot,
  );
  const viewport = useViewport();
  const visible = useCanvasViewportSizeStore((s) => s.visible);
  const width = useCanvasViewportSizeStore((s) => s.width);
  const height = useCanvasViewportSizeStore((s) => s.height);
  const clip =
    visible.width && visible.height ? visible : { x: 0, y: 0, width, height };
  const anchor = state.suggestion
    ? captionAnchor(state.suggestion.completion)
    : null;
  if (!anchor) return { state, caption: null };
  const left = anchor.box.x * viewport.scale + viewport.x;
  const top =
    (anchor.box.y + anchor.box.h) * viewport.scale + viewport.y + CAPTION_GAP;
  const inside =
    left >= clip.x &&
    left < clip.x + clip.width &&
    top >= clip.y &&
    top < clip.y + clip.height;
  return { state, caption: inside ? { left, top } : null };
}
