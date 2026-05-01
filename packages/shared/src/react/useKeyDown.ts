import { useWindowEvent } from './useWindowEvent';

export function useKeyDown(
  callback: (e: KeyboardEvent) => void,
  enabled = true,
  capture = false,
) {
  useWindowEvent('keydown', callback, enabled, capture);
}
