/**
 * Building blocks for a scene's `render(t)`: everything here is a pure
 * function of scene time, so seeking in either direction reproduces a moment.
 * An element is marked with the scene ms it appeared at; the clock sets every
 * animation inside it to `t - start`.
 */

const starts = new WeakMap<Element, number>();

/** Record the scene ms at which `element` (and the animations inside it) begins. */
export function markStart(element: Element, ms: number): void {
  starts.set(element, ms);
}

/** Scene ms for an animation: the nearest marked ancestor of its target, else 0. */
export function startOf(animation: Animation): number {
  const target = (animation.effect as KeyframeEffect | null)?.target ?? null;
  for (let node: Element | null = target; node; node = node.parentElement) {
    const start = starts.get(node);
    if (start !== undefined) return start;
  }
  return 0;
}

export interface TrackTiming {
  start: number;
  duration: number;
  delay?: number;
  easing?: string;
  fill?: FillMode;
}

/** A scene-owned animation on `element`, paused and positioned by the clock. */
export function track(
  element: Element,
  keyframes: Keyframe[],
  timing: TrackTiming,
): Animation {
  const { start, ...options } = timing;
  const animation = element.animate(keyframes, { fill: 'both', ...options });
  animation.pause();
  markStart(element, start);
  return animation;
}

export type TimedKeyframe = Keyframe & { at: number };

/**
 * One track across the whole scene: each step is a keyframe at scene ms `at`.
 * An element that changes several times (arrives, stays, leaves) keeps one
 * animation, so no two tracks fight over the same property.
 */
export function keyframesAt(
  element: Element,
  duration: number,
  steps: TimedKeyframe[],
): Animation {
  const keyframes = steps.map(({ at, ...frame }) => ({
    offset: at / duration,
    ...frame,
  }));
  return track(element, keyframes, { start: 0, duration });
}

export interface CameraShot {
  at: number;
  /** World offset in screen px, applied before the zoom. */
  x: number;
  y: number;
  zoom: number;
}

export interface CameraView {
  x: number;
  y: number;
  zoom: number;
}

/** Ease in and out (cubic): slow off one shot, slow into the next. */
const easeInOut = (p: number) =>
  p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2;

/**
 * The canvas camera at scene time `t`: where panning and zooming have taken
 * the view, easing from each shot to the next and holding before the first
 * and after the last. A plain function of `t`, so the scene can set the world's
 * transform and everything drawn at screen scale (names, the agent's overlay)
 * from the same view on the same frame.
 */
export function cameraAt(shots: readonly CameraShot[], t: number): CameraView {
  const first = shots[0];
  if (!first) return { x: 0, y: 0, zoom: 1 };
  const next = shots.findIndex((shot) => shot.at > t);
  if (next === 0) return { x: first.x, y: first.y, zoom: first.zoom };
  const from = shots[next === -1 ? shots.length - 1 : next - 1]!;
  const to = next === -1 ? undefined : shots[next]!;
  if (!to) return { x: from.x, y: from.y, zoom: from.zoom };
  const p = easeInOut((t - from.at) / (to.at - from.at));
  const mix = (a: number, b: number) => a + (b - a) * p;
  return {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    zoom: mix(from.zoom, to.zoom),
  };
}

/** The prefix of `text` typed by `t`, one character per `msPerChar` from `start`. */
export function typed(
  text: string,
  start: number,
  msPerChar: number,
  t: number,
): string {
  if (t < start) return '';
  return text.slice(
    0,
    Math.min(text.length, Math.floor((t - start) / msPerChar)),
  );
}

/** Half-open interval test: `from <= t < to`. */
export function between(t: number, from: number, to: number): boolean {
  return t >= from && t < to;
}

export interface PresenceSpan {
  from: number;
  to: number;
  host: Element;
  /** Builds the element once; it is reused each time the span is entered. */
  create(): Element;
  /**
   * Fits the element to what it depends on outside the scene (layout, size),
   * on every sync inside the span, so a resized page never shows it stale.
   */
  place?(node: Element): void;
}

export interface Presence {
  sync(t: number): void;
  clear(): void;
}

/** Elements that exist only inside their span; each is created once and reused. */
export function presence(spans: PresenceSpan[]): Presence {
  const made = new Map<PresenceSpan, Element>();
  const element = (span: PresenceSpan) => {
    let node = made.get(span);
    if (!node) {
      node = span.create();
      markStart(node, span.from);
      made.set(span, node);
    }
    return node;
  };
  return {
    sync(t) {
      for (const span of spans) {
        if (between(t, span.from, span.to)) {
          const node = element(span);
          if (node.parentNode !== span.host) span.host.append(node);
          span.place?.(node);
        } else {
          made.get(span)?.remove();
        }
      }
    },
    clear() {
      made.forEach((node) => node.remove());
    },
  };
}
