import { useCallback, type ReactNode } from 'react';
import './OverflowFadeText.css';

/** Measure the text and its viewport separately so only clipped text is faded. */
export function OverflowFadeText({
  children,
  className = '',
  title,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
}) {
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
    observer.observe(content);
    measure();
    return () => observer.disconnect();
  }, []);

  return (
    <span
      ref={measureRef}
      className={`overflow-fade-text ${className}`}
      title={title}
    >
      <span>{children}</span>
    </span>
  );
}
