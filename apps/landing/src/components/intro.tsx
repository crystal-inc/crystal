'use client';

import { useEffect, useState, type JSX } from 'react';
import { CRYSTAL_MARK_PATHS, CRYSTAL_MARK_VIEW_BOX } from './crystal-mark';

/** Total runtime of the load sequence; the overlay unmounts afterwards. */
const INTRO_TOTAL_MS = 3900;

/** The dot's radius as a share of --mark-w (globals.css --dot-r). */
const DOT_RADIUS_OF_MARK = 0.13814;

/** The arc's radius as a multiple of --band-height (globals.css --arc-r). */
const ARC_RADIUS_OF_BAND = 3;

/**
 * Publish the precise camera zoom (`--zoom-s` = arc-r ÷ dot-r) as a plain
 * number. CSS cannot divide two lengths portably (the tan(atan2()) trick
 * fails in Safari), so the two lengths are measured through a hidden probe
 * and divided here; every `--zoom-*` / `--dotc-*` var derives from the
 * number with Safari-safe arithmetic. The property is left in place after
 * the intro — dot-to-band on the hero field reads the derived vars slightly
 * past the overlay's unmount.
 */
function publishZoomScale(): void {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;' +
    'width:var(--mark-w);height:var(--band-height);';
  document.body.appendChild(probe);
  const { width: markW, height: bandH } = probe.getBoundingClientRect();
  probe.remove();
  const dotR = markW * DOT_RADIUS_OF_MARK;
  if (dotR <= 0) return;
  document.documentElement.style.setProperty(
    '--zoom-s',
    String((bandH * ARC_RADIUS_OF_BAND) / dotR),
  );
}

/**
 * The load sequence, played entirely on the REAL mark — a simple, pure-CSS
 * formation (no animation runtime in the bundle, and transform/opacity
 * keyframes run on the compositor, immune to boot-time main-thread jank):
 * the C settles in, the dot springs in a beat later, both ending on identity
 * so the mark is the exact SVG. Then the camera pushes into the mark's own
 * DOT (path 2) while the hero's live-gradient window (dot-to-band) takes
 * over its exact screen position and morphs into the bottom band. Keyframes
 * live in globals.css.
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

  useEffect(() => {
    publishZoomScale();
    window.addEventListener('resize', publishZoomScale);
    return () => window.removeEventListener('resize', publishZoomScale);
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
          </defs>
          {/* The C settles in — real geometry, ends on identity. */}
          <path
            className="[transform-box:fill-box] origin-center animate-[mark-form_0.7s_cubic-bezier(0.2,0.8,0.2,1)_0.35s_both]"
            d={CRYSTAL_MARK_PATHS[0]}
            fill="url(#crystal-intro-fill)"
          />
          {/* The mark's own dot (path 2), springing in a beat later — the
              hero's live-gradient window takes over at its exact screen
              position as the zoom begins. */}
          <path
            className="[transform-box:fill-box] origin-center animate-[dot-form_0.7s_cubic-bezier(0.34,1.4,0.64,1)_0.55s_both,dot-hide_0.4s_ease_1.95s_forwards]"
            d={CRYSTAL_MARK_PATHS[1]}
            fill="url(#crystal-intro-fill)"
          />
        </svg>
      </div>
    </div>
  );
}
