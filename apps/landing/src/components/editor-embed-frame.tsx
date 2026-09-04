'use client';

import { useEffect, useRef, useState, type JSX } from 'react';

const EMBED_SRC = '/editor-embed.html';

/** The snapshot's design width — the scale divides the figure width by it. */
const EMBED_DESIGN_WIDTH = 1200;

/**
 * The editor snapshot iframe, with its SRC deferred past the page's initial
 * load. Parsing the embed (a ~210KB document with the product's full CSS) is
 * the heaviest main-thread work on boot, and it used to land exactly inside
 * the intro's formation window — starving the rAF-driven animation into a
 * slideshow. The frame is invisible behind the intro overlay until ~2.6s and
 * the figure only rises at 4.2s, so deferring costs nothing visible.
 *
 * When the document is already loaded (a later client-side visit, tests),
 * the src is set immediately.
 */
export function EditorEmbedFrame({
  className,
  title,
}: {
  className: string;
  title: string;
}): JSX.Element {
  // ALWAYS starts without a src — matching the server HTML. Initializing
  // from `document.readyState` here caused a hydration mismatch when the
  // load finished before hydration: React 19 does not patch a mismatched
  // attribute, so the iframe kept the server's empty src while the state
  // said otherwise and the effect below saw nothing left to do.
  const [src, setSrc] = useState<string | undefined>(undefined);
  const frameRef = useRef<HTMLIFrameElement>(null);

  // The embed's scale factor, MEASURED and published as a plain number on
  // the figure (`--embed-scale`). CSS cannot divide two lengths portably —
  // the tan(atan2()) trick works in Chrome/Firefox but not reliably in
  // Safari — so the division happens here and CSS only multiplies.
  useEffect(() => {
    const figure = frameRef.current?.parentElement;
    if (!figure) return;
    const apply = () => {
      figure.style.setProperty(
        '--embed-scale',
        String(figure.clientWidth / EMBED_DESIGN_WIDTH),
      );
    };
    apply();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(apply);
    observer.observe(figure);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A document that already finished loading (client-side revisit, or a
    // boot fast enough that `load` beat hydration) gets the src right away;
    // a still-loading one defers past its load event so parsing the embed
    // cannot starve the intro animation's first seconds.
    const arm = (delay: number) => {
      timer = setTimeout(() => setSrc(EMBED_SRC), delay);
    };
    const onLoad = () => arm(600);
    if (document.readyState === 'complete') {
      arm(0);
    } else {
      window.addEventListener('load', onLoad, { once: true });
    }
    return () => {
      window.removeEventListener('load', onLoad);
      clearTimeout(timer);
    };
  }, []);

  return (
    /* Same-origin and unsandboxed ON PURPOSE: the embed is our own static
       file with scripts stripped, and the playground drives its REAL Layers
       panel + Inspector through `contentDocument`. Still inert and
       pointer-transparent — the playground routes panel clicks itself. */
    <iframe
      aria-hidden="true"
      className={className}
      data-editor-chrome=""
      inert
      loading="eager"
      ref={frameRef}
      src={src}
      tabIndex={-1}
      title={title}
    />
  );
}
