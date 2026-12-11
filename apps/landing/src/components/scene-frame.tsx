'use client';

import type { JSX } from 'react';

/** The scene page protocol (apps/landing/scenes/kit/runtime/host.ts). */
const SCENE_MESSAGE = 'crystal-scene';

interface SceneFrameProps {
  /** A built scene page, e.g. /scenes/agent-turn.html. */
  src: string;
  /** What the scene shows, for people who cannot see it. */
  label: string;
  /** The scene page's natural width in CSS px. */
  width: number;
  /** How much of the scene must be on screen for it to play, 0 to 1. */
  playFrom?: number;
  /** Starts held (`data-scene-hold`), until the page around it lets it play. */
  held?: boolean;
  /** The segment of the scene to play (`data-scene-segment`), else all of it. */
  segment?: string;
  className?: string;
}

/**
 * Fit the scene to its box (a narrower `--embed-width` in CSS shows only part
 * of it), as tall as the box, and play it while it is on screen: paused off
 * it, it goes on from the same moment when it returns.
 *
 * The page around it may hold it (`data-scene-hold` on the box) or name the
 * segment of the scene to play (`data-scene-segment`): set as attributes, so
 * a scroll or hover handler steers the scene without a render.
 */
function connectScene(
  frame: HTMLIFrameElement,
  width: number,
  playFrom: number,
) {
  const box = frame.parentElement;
  if (!box) return;

  const fit = () => {
    const shown =
      Number(getComputedStyle(box).getPropertyValue('--embed-width')) || width;
    const scale = box.clientWidth / shown;
    box.style.setProperty('--embed-scale', String(scale));
    box.style.setProperty(
      '--embed-frame-height',
      `${box.clientHeight / scale}px`,
    );
  };
  fit();
  const resize =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
  resize?.observe(box);

  let inView = typeof IntersectionObserver === 'undefined';
  // A window still waiting to arrive (entrance.css) would play unseen: its
  // scene starts when the window does.
  const figure = box.closest('figure');
  let waiting = Boolean(
    figure?.getAnimations?.().some((animation) => {
      const delay = animation.effect?.getTiming().delay ?? 0;
      return Number(animation.currentTime ?? 0) < delay;
    }),
  );
  const post = () => {
    const playing = inView && !waiting && !box.hasAttribute('data-scene-hold');
    frame.contentWindow?.postMessage(
      playing
        ? {
            type: SCENE_MESSAGE,
            action: 'play',
            segment: box.dataset.sceneSegment,
          }
        : { type: SCENE_MESSAGE, action: 'pause' },
      location.origin,
    );
  };
  const steering =
    typeof MutationObserver === 'undefined' ? null : new MutationObserver(post);
  steering?.observe(box, {
    attributeFilter: ['data-scene-hold', 'data-scene-segment'],
  });
  const onArrival = () => {
    if (!waiting) return;
    waiting = false;
    post();
  };
  figure?.addEventListener('animationstart', onArrival);
  const visibility =
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(
          ([entry]) => {
            inView = Boolean(entry?.isIntersecting);
            post();
          },
          { threshold: playFrom },
        );
  visibility?.observe(box);
  // A scene that loads while on screen starts on load.
  frame.addEventListener('load', post);
  post();

  return () => {
    resize?.disconnect();
    visibility?.disconnect();
    steering?.disconnect();
    frame.removeEventListener('load', post);
    figure?.removeEventListener('animationstart', onArrival);
  };
}

/** A built scene, embedded as an inert same-origin page and described by its label. */
export function SceneFrame({
  src,
  label,
  width,
  playFrom = 0.35,
  held = false,
  segment,
  className,
}: SceneFrameProps): JSX.Element {
  return (
    <div
      aria-label={label}
      className={className}
      data-scene-hold={held ? '' : undefined}
      data-scene-segment={segment}
      role='img'
    >
      <iframe
        aria-hidden='true'
        inert
        loading='lazy'
        ref={(frame) =>
          frame ? connectScene(frame, width, playFrom) : undefined
        }
        src={src}
        // A picture, not a page: the wheel and pointer go to the landing
        // underneath, whose scrolling (Lenis) listens on its own window.
        style={{ pointerEvents: 'none' }}
        tabIndex={-1}
        title={label}
      />
      {/* WebKit routes the wheel by frame, ignoring the iframe's
          pointer-events and inert: without a layer of the landing's own over
          the scene, the wheel goes into the scene and the page does not
          scroll (Safari, and browsers built on WebKit). */}
      <span
        aria-hidden='true'
        data-scene-cover
        style={{ position: 'absolute', inset: 0 }}
      />
    </div>
  );
}
