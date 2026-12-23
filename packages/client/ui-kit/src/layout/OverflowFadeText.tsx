import { useCallback, type ComponentPropsWithoutRef } from 'react';
import { Tooltip, type TooltipProps } from '../overlays/Tooltip';
import './OverflowFadeText.css';

/** Measure the text and its viewport separately so only clipped text is faded. */
export function OverflowFadeText({
  children,
  className = '',
  align = 'start',
  title,
  tooltipPlacement,
  ...props
}: ComponentPropsWithoutRef<'span'> & {
  align?: 'start' | 'end';
  tooltipPlacement?: TooltipProps['placement'];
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
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  const label = (
    <span
      {...props}
      data-align-end={align === 'end' ? '' : undefined}
      ref={measureRef}
      className={`overflow-fade-text ${className}`}
    >
      <span>{children}</span>
    </span>
  );
  return title ? (
    <Tooltip text={title} placement={tooltipPlacement}>
      {label}
    </Tooltip>
  ) : (
    label
  );
}
