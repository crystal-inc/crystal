import {
  GENERATION_LOADER_DOT_ACTIVE_COLOR,
  GENERATION_LOADER_DOT_IDLE_COLOR,
} from '../config';

/** Which dot is AI-coloured at `elapsedMs`, given the per-step hold + dot count. */
export function loaderDotIndex(elapsedMs: number, stepMs: number, count: number): number {
  if (stepMs <= 0 || count <= 0) return 0;
  return Math.floor(elapsedMs / stepMs) % count;
}

/** The per-dot colour array: the active index is AI-pink, all others idle pink. */
export function dotColors(activeIndex: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) =>
    i === activeIndex ? GENERATION_LOADER_DOT_ACTIVE_COLOR : GENERATION_LOADER_DOT_IDLE_COLOR,
  );
}
