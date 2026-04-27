import { useCallback, type RefObject } from 'react';
import { useWindowEvent } from './useWindowEvent';

export function useClickOutside(
  ref: RefObject<HTMLElement | null>,
  callback: () => void,
  enabled: boolean,
) {
  const handler = useCallback(
    (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) callback();
    },
    [ref, callback],
  );
  useWindowEvent('mousedown', handler, enabled);
}
