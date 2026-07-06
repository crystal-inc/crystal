/**
 * glaze's own paint / fill / stroke shapes, defined STRUCTURALLY here.
 *
 * glaze is our own design tool, but the SDK stays NEUTRAL: these mirror
 * `@repo/paint`'s runtime shapes by structure ONLY — there is deliberately NO
 * `@repo/*` import, so the SDK never takes a dependency on the host engine. A
 * value produced against these interfaces is assignable to the real engine
 * types at the host boundary because the fields line up 1:1.
 *
 * (Task 3 adds `GlazeSurface` / `GlazeHandle` alongside these paint types.)
 */

/** Straight (non-premultiplied) RGBA, every channel normalized to 0..1. */
export interface GlazeRGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** One gradient color-stop: a position in 0..1 and its RGBA color. */
export interface GlazeColorStop {
  position: number;
  color: GlazeRGBA;
}

/**
 * A glaze paint — solid or gradient. glaze is ANGLE-BASED for linear gradients
 * (a CSS-style degrees value, no matrix / endpoint pair), which is why the
 * glaze converter is the simplest of the three (~1:1).
 */
export type GlazePaint =
  | { type: 'solid'; color: GlazeRGBA }
  | { type: 'linear-gradient'; angle: number; stops: GlazeColorStop[] }
  | {
      type: 'radial-gradient';
      center?: { x: number; y: number };
      radius?: { x: number; y: number };
      stops: GlazeColorStop[];
    };

/** A glaze fill wrapper: a paint plus its display flags. */
export interface GlazeFill {
  paint: GlazePaint;
  opacity: number;
  visible: boolean;
}

/** A glaze stroke: a paint plus width, alignment, and display flags. */
export interface GlazeStroke {
  paint: GlazePaint;
  width: number;
  position: 'inside' | 'outside' | 'center';
  opacity: number;
  visible: boolean;
}
