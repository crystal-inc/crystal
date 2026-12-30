import { useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useMountEffect } from '@repo/shared/react';

/** Nearer to the end than this, the reader follows the latest message. */
const AT_END_PX = 48;
/** This soon after a move of the reader another may still belong to it. */
const READING_MS = 150;

/**
 * Keeps a conversation where its reader is: on the latest message while they
 * are at the end, else on what they look at. `drawAbove` runs an update that
 * adds older messages and leaves what is on screen where it was. While the
 * reader scrolls it does nothing and answers false: a view that a script moves
 * in the middle of a scroll loses the rest of it.
 */
export function useReadingPlace(
  scrollRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLElement | null>,
) {
  // `height` is the one whose end was followed last.
  const place = useRef({
    follows: true,
    top: 0,
    height: 0,
    movedAt: -Infinity,
  });

  // Only the reader moves the conversation up; a longer answer does not.
  const read = (scroll: HTMLElement) => {
    const { scrollTop, scrollHeight, clientHeight } = scroll;
    if (scrollTop < place.current.top)
      place.current.movedAt = performance.now();
    if (scrollHeight - scrollTop - clientHeight < AT_END_PX)
      place.current.follows = true;
    else if (scrollTop < place.current.top) place.current.follows = false;
    place.current.top = scrollTop;
  };

  useMountEffect(() => {
    const scroll = scrollRef.current;
    const list = listRef.current;
    if (!scroll || !list) return;
    let frame = 0;
    const onScroll = () => read(scroll);
    const onWheel = () => {
      place.current.movedAt = performance.now();
    };
    const scrollToLatest = () => {
      if (!place.current.follows) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        read(scroll);
        const height = scroll.scrollHeight;
        // Only what grows below is followed, not what `drawAbove` added.
        if (!place.current.follows || height === place.current.height) return;
        place.current.height = height;
        scroll.scrollTop = height;
        read(scroll);
      });
    };
    scroll.addEventListener('scroll', onScroll, { passive: true });
    scroll.addEventListener('wheel', onWheel, { passive: true });
    const observer =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(scrollToLatest);
    observer?.observe(list, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
    });
    const resize =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(scrollToLatest);
    resize?.observe(list);
    scrollToLatest();
    return () => {
      scroll.removeEventListener('scroll', onScroll);
      scroll.removeEventListener('wheel', onWheel);
      observer?.disconnect();
      resize?.disconnect();
      cancelAnimationFrame(frame);
    };
  });

  return {
    drawAbove(draw: () => void): boolean {
      const scroll = scrollRef.current;
      if (scroll) read(scroll);
      if (performance.now() - place.current.movedAt < READING_MS) return false;
      const height = scroll?.scrollHeight ?? 0;
      const fromEnd = height - (scroll?.scrollTop ?? 0);
      flushSync(draw);
      if (!scroll) return true;
      place.current.height += scroll.scrollHeight - height;
      // Not by what was added: a browser may have moved the view that far already.
      scroll.scrollTop = scroll.scrollHeight - fromEnd;
      read(scroll);
      return true;
    },
  };
}
