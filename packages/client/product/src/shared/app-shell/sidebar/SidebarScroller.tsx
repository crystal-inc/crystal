import { useCallback, type ReactNode } from 'react';
import {
  connectScrollFade,
  SCROLL_FADE_MASK,
} from '@/shared/scroll/connectScrollFade';

/** The part of a sidebar that scrolls, fading at an end while there is more past it. */
export function SidebarScroller({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const connect = useCallback((scroller: HTMLDivElement | null) => {
    const list = scroller?.firstElementChild;
    if (!scroller || !(list instanceof HTMLElement)) return;
    return connectScrollFade(scroller, list, 'y');
  }, []);
  return (
    <div
      ref={connect}
      className='min-h-0 flex-1 overflow-y-auto [scrollbar-width:none]'
      style={{
        maskImage: SCROLL_FADE_MASK.y,
        WebkitMaskImage: SCROLL_FADE_MASK.y,
      }}
    >
      <div className={className}>{children}</div>
    </div>
  );
}
