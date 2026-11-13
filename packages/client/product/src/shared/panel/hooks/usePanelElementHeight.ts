import { useCallback, useState } from 'react';

/** Observe the border box of the element that owns the height being measured. */
export function usePanelElementHeight() {
  const [height, setHeight] = useState<number | null>(null);
  const ref = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const measure = () => {
      const height = Math.round(element.getBoundingClientRect().height);
      setHeight(height > 0 ? height : null);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element, { box: 'border-box' });
    return () => observer.disconnect();
  }, []);
  return [height, ref] as const;
}
