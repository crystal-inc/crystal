/**
 * Connects a scene page to whoever is looking at it: the landing (play /
 * pause messages from the same origin, play naming one of the scene's
 * segments to loop that one alone), a fixed moment (`?t=<ms>`), the capture
 * and check scripts (`?capture`, driving `window.__scene.seek`), and reduced
 * motion, which shows the scene's still.
 *
 * `?view=<name>` marks the page (`<html data-view>`) for a scene whose
 * stylesheet shows one part of it alone, as a second frame of the same
 * timeline.
 */
import {
  createSceneClock,
  type SceneClock,
  type SceneDefinition,
} from './clock';
import { mountPreview } from './preview';
import { startOf } from './timeline';

export const SCENE_MESSAGE = 'crystal-scene';

export type SceneMessage =
  | { type: typeof SCENE_MESSAGE; action: 'play'; segment?: string }
  | { type: typeof SCENE_MESSAGE; action: 'pause' }
  | { type: typeof SCENE_MESSAGE; action: 'seek'; t: number };

export interface SceneHandle {
  id: string;
  duration: number;
  still: number;
  labels: Readonly<Record<string, number>>;
  /** Shows moment `t` once fonts, images and two frames have settled. */
  seek(t: number): Promise<void>;
}

declare global {
  interface Window {
    __scene: SceneHandle;
  }
}

const isSceneMessage = (data: unknown): data is SceneMessage =>
  typeof data === 'object' &&
  data !== null &&
  (data as SceneMessage).type === SCENE_MESSAGE;

export function startScene(
  scene: SceneDefinition,
  win: Window = window,
): SceneClock {
  const doc = win.document;
  const clock = createSceneClock(scene, {
    requestFrame: (cb) => win.requestAnimationFrame(cb),
    cancelFrame: (id) => win.cancelAnimationFrame(id),
    animations: () => doc.getAnimations(),
    startOf,
  });
  const params = new URLSearchParams(win.location.search);
  const view = params.get('view');
  if (view) doc.documentElement.dataset.view = view;
  const fixed = params.has('t') || params.has('capture');
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
  let wanted = false;
  // Whether the scene has been played yet: until then a play starts it.
  let started = false;
  // The segment being played; undefined for the whole scene.
  let segment: string | undefined;
  const startOfPlay = () => (segment && scene.segments?.[segment]?.[0]) || 0;

  const showStill = () => {
    wanted = false;
    clock.pause();
    clock.seek(scene.still);
  };
  const resume = () => {
    if (wanted && !doc.hidden) clock.play();
  };

  if (reduced.matches) showStill();
  else clock.seek(params.has('t') ? Number(params.get('t')) : 0);

  reduced.addEventListener('change', (event) => {
    if (event.matches) showStill();
  });

  win.addEventListener('message', (event) => {
    if (event.origin !== win.location.origin || !isSceneMessage(event.data))
      return;
    const message = event.data;
    if (message.action === 'seek') {
      wanted = false;
      clock.pause();
      clock.seek(message.t);
    } else if (message.action === 'pause') {
      // Held where it is: played again, it goes on from this moment, so a
      // reader scrolling back finds the turn where they left it, not empty.
      wanted = false;
      clock.pause();
    } else if (!reduced.matches && !fixed) {
      const range =
        message.segment === undefined
          ? undefined
          : scene.segments?.[message.segment];
      const next = range ? message.segment : undefined;
      if (wanted && next === segment) return;
      wanted = true;
      if (next !== segment || !started) {
        // Another segment, or the first play: from its start, looping in it.
        segment = next;
        started = true;
        clock.pause();
        clock.setRange(range);
        clock.seek(startOfPlay());
      }
      resume();
    }
  });

  doc.addEventListener('visibilitychange', () => {
    if (doc.hidden) clock.pause();
    else resume();
  });

  // A scene may frame itself for its window's width: redraw a held moment
  // when that changes (a phone turned on its side). Playback redraws anyway.
  win.addEventListener('resize', () => {
    if (!clock.playing) clock.seek(clock.time);
  });

  if (params.has('preview')) mountPreview(clock, scene, doc.body);

  const frame = () =>
    new Promise<void>((resolve) => win.requestAnimationFrame(() => resolve()));
  win.__scene = {
    id: scene.id,
    duration: scene.duration,
    still: scene.still,
    labels: scene.labels,
    async seek(t) {
      wanted = false;
      clock.pause();
      clock.seek(t);
      await doc.fonts.ready;
      await Promise.all(
        Array.from(doc.images, (image) =>
          image.decode().catch(() => undefined),
        ),
      );
      await frame();
      await frame();
    },
  };

  return clock;
}
