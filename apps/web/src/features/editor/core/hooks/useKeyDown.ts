import { useEffect } from 'react';

export function useKeyDown(
  callback: (e: KeyboardEvent) => void,
  enabled = true,
  capture = false,
) {
  useEffect(() => {
    if (!enabled) return;
    window.addEventListener('keydown', callback, capture);
    return () => window.removeEventListener('keydown', callback, capture);
  }, [callback, enabled, capture]);
}
