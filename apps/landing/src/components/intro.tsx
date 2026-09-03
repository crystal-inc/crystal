'use client';

import { useEffect, useState, type JSX } from 'react';
import { CRYSTAL_MARK_PATHS, CRYSTAL_MARK_VIEW_BOX } from './crystal-mark';

/** Total runtime of the load sequence; the overlay unmounts afterwards. */
const INTRO_TOTAL_MS = 3900;

/**
 * The load sequence, played entirely on the REAL mark — no rebuilt geometry.
 * The full mark fades in; then the camera pushes into the mark's own DOT
 * (path 2, a true circle in the logo). The C-shape rides the zoom out of
 * frame while the hero's live-gradient window (dot-to-band, a circle at the
 * dot's exact screen position) crossfades over the dot and morphs into the
 * bottom band. Keyframes live in globals.css.
 */
export function Intro(): JSX.Element | null {
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    const reduceMotion =
      typeof window.matchMedia !== 'function' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(
      () => setPlaying(false),
      reduceMotion ? 0 : INTRO_TOTAL_MS,
    );
    return () => clearTimeout(timer);
  }, []);

  if (!playing) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[100] bg-white animate-[overlay-out_0.9s_ease_2.9s_forwards]"
    >
      {/* Zoom origin sits on the mark's dot: (325.2+32)/452 × (193.4+32)/450,
          so the dot only GROWS in place while the C-shape exits the frame. */}
      {/* Fullscreen zoom stage: transform-origin is in viewport coordinates,
          computed (globals.css) so this ONE rigid transform carries the whole
          mark together — its dot lands exactly on the bottom arc. */}
      <div className="absolute inset-0 grid transform-gpu place-items-center [transform-origin:var(--zoom-ox)_var(--zoom-oy)] animate-[zoom-in_2.4s_linear_0.5s_forwards]">
        <svg
          className="h-auto w-(--mark-w) overflow-visible"
          viewBox={CRYSTAL_MARK_VIEW_BOX}
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient
              gradientUnits="userSpaceOnUse"
              id="crystal-intro-fill"
              x1="210"
              x2="120"
              y1="-20"
              y2="400"
            >
              <stop offset="0%" stopColor="#ECA36B" />
              <stop offset="30%" stopColor="#F8D9C8" />
              <stop offset="48%" stopColor="#FDF0EC" />
              <stop offset="70%" stopColor="#F5A9BC" />
              <stop offset="100%" stopColor="#F290A9" />
            </linearGradient>
            <filter id="crystal-intro-goo">
              <feGaussianBlur in="SourceGraphic" result="blur" stdDeviation="16" />
              <feColorMatrix
                in="blur"
                mode="matrix"
                values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -11"
              />
            </filter>
          </defs>
          {/* THE FORMATION: four circles pop in at the REAL positions of the
              mark's lobes and dot (measured from the paths), then two goo
              bridges liquidly join three of them — you watch the logo form.
              The whole liquid group then fades as the real paths fade in
              underneath, IN PLACE: the liquid sets into the crisp mark, so
              the final logo is always the true SVG, never an approximation. */}
          <g
            className="animate-[dot-hide_0.4s_ease_1.5s_forwards]"
            filter="url(#crystal-intro-goo)"
          >
            <circle
              className="[transform-box:fill-box] origin-center animate-[mark-pop_0.55s_cubic-bezier(0.34,1.4,0.64,1)_both]"
              cx="192"
              cy="63"
              fill="url(#crystal-intro-fill)"
              r="63"
            />
            <circle
              className="[transform-box:fill-box] origin-center animate-[mark-pop_0.55s_cubic-bezier(0.34,1.4,0.64,1)_0.1s_both]"
              cx="64"
              cy="196"
              fill="url(#crystal-intro-fill)"
              r="63"
            />
            <circle
              className="[transform-box:fill-box] origin-center animate-[mark-pop_0.55s_cubic-bezier(0.34,1.4,0.64,1)_0.2s_both]"
              cx="196"
              cy="322"
              fill="url(#crystal-intro-fill)"
              r="63"
            />
            <circle
              className="[transform-box:fill-box] origin-center animate-[mark-pop_0.55s_cubic-bezier(0.34,1.4,0.64,1)_0.3s_both]"
              cx="325.2"
              cy="193.4"
              fill="url(#crystal-intro-fill)"
              r="62.4"
            />
            {/* The two liquid bridges — thick (r=42), so the joined
                silhouette sits close to the mark's real arms. */}
            <circle
              className="[transform-box:fill-box] origin-center animate-[neck-grow_0.7s_cubic-bezier(0.3,0,0.2,1)_0.5s_both]"
              cx="128"
              cy="129"
              fill="url(#crystal-intro-fill)"
              r="42"
            />
            <circle
              className="[transform-box:fill-box] origin-center animate-[neck-grow_0.7s_cubic-bezier(0.3,0,0.2,1)_0.5s_both]"
              cx="130"
              cy="259"
              fill="url(#crystal-intro-fill)"
              r="42"
            />
            {/* The real paths POUR INTO the liquid: fading in under the goo
                threshold, the parts the circles do not cover flow in like
                liquid, so the goo composition converges to EXACTLY the
                mark's shape before anything crossfades. */}
            <path
              className="animate-[dot-appear_0.5s_ease_1s_both]"
              d={CRYSTAL_MARK_PATHS[0]}
              fill="url(#crystal-intro-fill)"
            />
            <path
              className="animate-[dot-appear_0.5s_ease_1s_both]"
              d={CRYSTAL_MARK_PATHS[1]}
              fill="url(#crystal-intro-fill)"
            />
          </g>
          {/* The crisp mark. By the time this crossfades in (and the goo
              group above fades out), the liquid already HAS the mark's exact
              shape — the two differ only by the filter's slight rounding, so
              the switch is imperceptible. The C-shape rides the zoom out of
              frame. */}
          <path
            className="animate-[dot-appear_0.4s_ease_1.5s_both]"
            d={CRYSTAL_MARK_PATHS[0]}
            fill="url(#crystal-intro-fill)"
          />
          {/* The mark's own dot (path 2) — the hero's live-gradient window
              takes over at its exact screen position as the zoom begins. */}
          <path
            className="animate-[dot-appear_0.4s_ease_1.5s_both,dot-hide_0.4s_ease_1.95s_forwards]"
            d={CRYSTAL_MARK_PATHS[1]}
            fill="url(#crystal-intro-fill)"
          />
        </svg>
      </div>
    </div>
  );
}
