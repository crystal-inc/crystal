import { useCallback } from 'react';
import './pageTabs.css';

/** Fade only overflowing text, leaving short titles and trailing controls crisp. */
export function PageTabLabel({ children }: { children: string }) {
  const measureRef = useCallback((element: HTMLSpanElement | null) => {
    if (!element) return;
    const content = element.firstElementChild;
    if (!(content instanceof HTMLElement)) return;
    const measure = () =>
      element.toggleAttribute(
        'data-overflowing',
        content.getBoundingClientRect().width >
          element.getBoundingClientRect().width,
      );
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    // Track intrinsic text changes as well as the available width.
    observer.observe(content);
    measure();
    return () => observer.disconnect();
  }, []);
  return (
    <span
      ref={measureRef}
      className='editor-tab-label min-w-0 flex-1 overflow-hidden whitespace-nowrap'
    >
      <span className='inline-block'>{children}</span>
    </span>
  );
}
