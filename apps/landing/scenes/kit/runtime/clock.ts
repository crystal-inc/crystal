/**
 * The scene clock: the one source of time in a scene page. A scene's
 * discrete state is a pure `render(t)`; every animation in the page (the
 * scene's own tracks and the product's CSS keyframes) is paused and set to
 * scene time minus the moment its owner appeared. Seeking anywhere, in either
 * direction, therefore reproduces that moment exactly.
 */

export interface SceneDefinition {
  id: string;
  /** Length in ms. */
  duration: number;
  /** The moment (ms) shown under reduced motion. */
  still: number;
  loop: boolean;
  /** Named moments (ms), shown as markers in the preview. */
  labels: Readonly<Record<string, number>>;
  /**
   * Named stretches of the timeline ([from, to) in ms) that a host can play on
   * their own, looping within them: one version of the scene each.
   */
  segments?: Readonly<Record<string, readonly [number, number]>>;
  /** Idempotent: applies the scene's full discrete state at `t`. */
  render(t: number): void;
}

export interface ClockEnv {
  requestFrame(cb: (now: number) => void): number;
  cancelFrame(id: number): void;
  /** Every animation to drive, e.g. `document.getAnimations()`. */
  animations(): Animation[];
  /** Scene ms at which the animation's owner appeared. */
  startOf(animation: Animation): number;
}

export interface SceneClock {
  readonly time: number;
  readonly playing: boolean;
  /** Continue from `time`. */
  play(): void;
  pause(): void;
  seek(t: number): void;
  /** Playback speed for the preview; 1 by default. */
  setRate(rate: number): void;
  /**
   * Plays and loops within [from, to) only (a segment), or, with no
   * argument, the whole scene again.
   */
  setRange(range?: readonly [number, number]): void;
  onTick(listener: (t: number) => void): () => void;
}

export function createSceneClock(
  scene: SceneDefinition,
  env: ClockEnv,
): SceneClock {
  const listeners = new Set<(t: number) => void>();
  let time = 0;
  let playing = false;
  let rate = 1;
  let frame: number | null = null;
  let last: number | null = null;
  let range: readonly [number, number] = [0, scene.duration];

  const normalize = (t: number) => {
    const [from, to] = range;
    if (scene.loop && playing) {
      const length = to - from;
      return from + ((((t - from) % length) + length) % length);
    }
    return Math.min(Math.max(t, 0), scene.duration);
  };

  const apply = (t: number) => {
    time = t;
    scene.render(t);
    for (const animation of env.animations()) {
      animation.pause();
      // Before its owner appears an animation sits in its before phase.
      animation.currentTime = t - env.startOf(animation);
    }
    listeners.forEach((listener) => listener(t));
  };

  const step = (now: number) => {
    frame = null;
    if (!playing) return;
    if (last !== null) {
      const next = time + (now - last) * rate;
      if (!scene.loop && next >= range[1]) {
        playing = false;
        apply(range[1]);
        return;
      }
      apply(normalize(next));
    }
    last = now;
    frame = env.requestFrame(step);
  };

  return {
    get time() {
      return time;
    },
    get playing() {
      return playing;
    },
    play() {
      if (playing) return;
      playing = true;
      last = null;
      frame = env.requestFrame(step);
    },
    pause() {
      playing = false;
      last = null;
      if (frame !== null) env.cancelFrame(frame);
      frame = null;
    },
    seek(t) {
      apply(normalize(t));
    },
    setRate(next) {
      rate = next;
    },
    setRange(next) {
      range = next ?? [0, scene.duration];
    },
    onTick(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
