import { useEffect } from 'react';

export function useWindowEvent<K extends keyof WindowEventMap>(
  event: K,
  handler: (e: WindowEventMap[K]) => void,
  enabled: boolean = true,
  options?: boolean | AddEventListenerOptions,
): void {
  useEffect(() => {
    if (!enabled) return;
    window.addEventListener(event, handler, options);
    return () => window.removeEventListener(event, handler, options);
  }, [event, handler, enabled, options]);
}
