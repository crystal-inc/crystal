import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';

const EDGE_FADE = 16;

/** The mask a scroller connected below wears: its ends fade while there is more past them. */
export const SCROLL_FADE_MASK = {
  x: edgeFadeMask(
    'to right',
    'var(--scroll-fade-start, 0px)',
    'var(--scroll-fade-end, 0px)',
  ),
  y: edgeFadeMask(
    'to bottom',
    'var(--scroll-fade-start, 0px)',
    'var(--scroll-fade-end, 0px)',
  ),
} as const;

function setPixels(node: HTMLElement, name: string, width: number) {
  const value = width + 'px';
  if (node.style.getPropertyValue(name) !== value)
    node.style.setProperty(name, value);
}

/**
 * Keeps how much of `viewport`'s ends is faded in step with what is scrolled
 * out past them, and marks it `data-scroll-overflowing` while anything is.
 */
export function connectScrollFade(
  viewport: HTMLElement,
  content: HTMLElement,
  axis: 'x' | 'y',
): () => void {
  const sync = () => {
    const { width, height } = viewport.getBoundingClientRect();
    const [size, scroll, client, position] =
      axis === 'x'
        ? [
            width,
            viewport.scrollWidth,
            viewport.clientWidth,
            viewport.scrollLeft,
          ]
        : [
            height,
            viewport.scrollHeight,
            viewport.clientHeight,
            viewport.scrollTop,
          ];
    const overflow = Math.max(0, scroll - client);
    const fade = (hidden: number) =>
      Math.min(EDGE_FADE, size / 2, Math.max(0, hidden));
    viewport.toggleAttribute('data-scroll-overflowing', overflow > 0);
    setPixels(viewport, '--scroll-fade-start', fade(position));
    setPixels(viewport, '--scroll-fade-end', fade(overflow - position));
  };
  const observer = new ResizeObserver(sync);
  observer.observe(viewport);
  observer.observe(content);
  viewport.addEventListener('scroll', sync, { passive: true });
  sync();
  return () => {
    observer.disconnect();
    viewport.removeEventListener('scroll', sync);
  };
}
