import { useRef, useSyncExternalStore } from 'react';
import {
  getOpeningProgress,
  subscribeOpeningProgress,
} from '../opening/openingProgress';

/**
 * What opening `key` is waiting for when it is more than opening the file
 * (`Importing e2e.com…`), or `undefined`. Once seen it stays until the
 * opening is abandoned, so it leaves with the placeholder rather than the
 * moment the file is open.
 */
export function useOpeningNote(key: string | undefined): string | undefined {
  const kept = useRef<string | undefined>(undefined);
  return useSyncExternalStore(
    (changed) =>
      key === undefined
        ? () => {}
        : subscribeOpeningProgress(key, (progress) => {
            if (progress === null) kept.current = undefined;
            changed();
          }),
    () => {
      if (key === undefined) return undefined;
      const current = getOpeningProgress(key)?.note;
      if (current !== undefined) kept.current = current;
      return kept.current;
    },
  );
}
