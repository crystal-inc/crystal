'use client';

import Lenis from 'lenis';
import { useCallback, type JSX, type ReactNode } from 'react';
import { connectHeroMerge } from './hero-merge';

/**
 * Groups that arrive when they are first scrolled to (entrance.css): every
 * section's intro below the hero, then what it shows. The hero's agent
 * section, on a wide screen, arrives with the held window (hero-merge.ts).
 */
const ENTRANCES = [
  '[data-section]:not([data-section="hero"]) > .section-intro',
  '.toolkit-grid',
  '.direction-keys',
  '.effect-field',
  '.faq-list',
  '.download-keys',
  '.download-note',
].join(', ');

/**
 * Where a group starts to arrive: its top this far up from the window's
 * foot, where the eye already is, not as it peeks in at the bottom.
 */
const ARRIVE_ABOVE_FOOT = '22%';
/** The last of the hero to land; after it the intro has been seen. */
const INTRO_LAST = '[data-product-screen]';

/**
 * Plays each entrance the first time its group is scrolled to. Groups
 * already on screen, or passed, are left standing.
 *
 * Every arrival on the landing is a new visit: the hero's intro plays and
 * each group arrives again, back from contact or pricing as on a first load.
 * Once the intro has landed it is marked seen (data-intro-seen) for the rest
 * of this visit only, and the mark goes when the landing does.
 */
function connectEntrances(root: HTMLElement) {
  const page = document.documentElement;
  if (typeof IntersectionObserver === 'undefined') return;

  const groups = Array.from(
    root.querySelectorAll<HTMLElement>(ENTRANCES),
  ).filter((group) => group.getBoundingClientRect().top > window.innerHeight);
  const play = (group: HTMLElement) => {
    group.dataset.entrance = 'playing';
    observer.unobserve(group);
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries)
        if (isIntersecting) play(target as HTMLElement);
    },
    { rootMargin: `0px 0px -${ARRIVE_ABOVE_FOOT} 0px` },
  );
  for (const group of groups) {
    group.dataset.entrance = 'waiting';
    observer.observe(group);
  }

  // A group near the page's end may never climb that far: at the end, every
  // one still waiting on screen arrives.
  const onScroll = () => {
    if (window.scrollY + window.innerHeight < page.scrollHeight - 2) return;
    for (const group of groups)
      if (
        group.dataset.entrance === 'waiting' &&
        group.getBoundingClientRect().top < window.innerHeight
      )
        play(group);
  };
  window.addEventListener('scroll', onScroll, { passive: true });

  const onEnd = (event: AnimationEvent) => {
    if ((event.target as Element).matches(INTRO_LAST))
      page.setAttribute('data-intro-seen', '');
  };
  root.addEventListener('animationend', onEnd);

  return () => {
    observer.disconnect();
    window.removeEventListener('scroll', onScroll);
    root.removeEventListener('animationend', onEnd);
    for (const group of groups) delete group.dataset.entrance;
    page.removeAttribute('data-intro-seen');
  };
}

/**
 * How long the page is caught where a section has settled (catchScroll): at
 * least the first, then until the wheel or trackpad has been quiet for the
 * second, and never longer than the third, in ms.
 */
const CATCH_LEAST = 350;
const CATCH_QUIET = 140;
const CATCH_MOST = 900;

/** Inertial smooth scrolling for the landing. */
function connectScroll() {
  if (typeof window.ResizeObserver === 'undefined') return;
  // Twice Lenis's default lerp (0.1): about half the glide, closer to native.
  const lenis = new Lenis({ anchors: true, autoRaf: true, lerp: 0.2 });
  let frame: number | null = null;
  let onWheel: (() => void) | null = null;
  const release = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    if (onWheel) window.removeEventListener('wheel', onWheel);
    frame = null;
    onWheel = null;
    lenis.unlock();
  };

  /**
   * Stops the page where it is and takes no wheel or touch scrolling for a
   * moment, so the glide of a quick scroll ends here; the keyboard and the
   * scrollbar still scroll.
   */
  const catchScroll = () => {
    release();
    lenis.reset();
    lenis.lock();
    const caught = performance.now();
    let lastWheel = caught;
    onWheel = () => (lastWheel = performance.now());
    window.addEventListener('wheel', onWheel, { passive: true });
    const check = (now: number) => {
      const held = now - caught;
      if (
        held >= CATCH_MOST ||
        (held >= CATCH_LEAST && now - lastWheel >= CATCH_QUIET)
      )
        return release();
      frame = requestAnimationFrame(check);
    };
    frame = requestAnimationFrame(check);
  };

  return {
    catchScroll,
    disconnect: () => {
      release();
      lenis.destroy();
    },
  };
}

/**
 * The landing's scrolling, entrances and the hero's window holding as it is
 * scrolled to; all off under reduced motion.
 */
export function LandingMotion({
  children,
}: {
  children: ReactNode;
}): JSX.Element {
  const connect = useCallback((root: HTMLDivElement | null) => {
    if (!root || window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      return;
    const scroll = connectScroll();
    const disconnectEntrances = connectEntrances(root);
    const disconnectMerge = connectHeroMerge(root, {
      onSettled: scroll?.catchScroll,
    });
    return () => {
      scroll?.disconnect();
      disconnectEntrances?.();
      disconnectMerge?.();
    };
  }, []);

  // A box of its own, never `display: contents`: arriving from another page,
  // the router scrolls to the page's first box, and with none here it walks
  // on to the end of <body> and leaves the landing scrolled to its foot.
  return <div ref={connect}>{children}</div>;
}
