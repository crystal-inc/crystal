import { useMountEffect } from '@repo/shared/react';
import { useStableActions } from '@/shared/hooks/useStableActions';

/** A slice starts with this many items and never has fewer. */
const FEWEST_ITEMS = 4;
/** A slice that took less leaves room for a longer one. */
const SHORT_MS = 16;
/** A slice that took more is felt while typing. */
const LONG_MS = 50;

/**
 * Draws the rest of a long list a few items at a time, one slice after each
 * painted frame, for as long as it is mounted: the list itself draws what a
 * window shows and mounts this while anything is left. `onDraw` draws that
 * many more items before it returns, or answers false to be asked again after
 * the next frame. Every slice also costs a pass over the whole list, so a slice
 * does not shrink to an item or two on a busy machine.
 */
export function RestInSlices({
  onDraw,
}: {
  onDraw(count: number): boolean | void;
}) {
  const newest = useStableActions({ onDraw });
  useMountEffect(() => {
    let mounted = true;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let count = FEWEST_ITEMS;
    const drawSlice = () => {
      const started = performance.now();
      const drew = newest.onDraw(count) !== false;
      const took = performance.now() - started;
      if (drew && took < SHORT_MS) count *= 2;
      else if (took > LONG_MS)
        count = Math.max(FEWEST_ITEMS, Math.floor(count / 2));
      if (mounted) afterPaint();
    };
    const afterPaint = () => {
      frame = requestAnimationFrame(() => {
        timer = setTimeout(drawSlice, 0);
      });
    };
    afterPaint();
    return () => {
      mounted = false;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  });
  return null;
}
