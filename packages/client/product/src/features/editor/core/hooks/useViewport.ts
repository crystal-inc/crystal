import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useShallow } from 'zustand/react/shallow';

/** Wraps Zustand viewport store. Returns pan/zoom state and setters. */
export function useViewport() {
  const x = useViewportStore((s) => s.x);
  const y = useViewportStore((s) => s.y);
  const scale = useViewportStore((s) => s.scale);
  const setViewport = useViewportStore((s) => s.setViewport);
  const resetViewport = useViewportStore((s) => s.resetViewport);
  return { x, y, scale, setViewport, resetViewport };
}

/** Only viewport action functions — NEVER re-renders (stable refs, stable object). */
export function useViewportActions() {
  return useViewportStore(
    useShallow((s) => ({
      setViewport: s.setViewport,
      resetViewport: s.resetViewport,
    })),
  );
}
