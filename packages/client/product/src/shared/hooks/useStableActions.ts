import { useLayoutEffect, useMemo, useRef } from 'react';

/**
 * The given actions as an object that stays the same while the same ones are
 * offered; each runs the newest version. For actions that close over state
 * which changes often and are handed to many rows, so the rows are not drawn
 * again for it. Only for calling from events and effects, never while drawing.
 */
export function useStableActions<T extends object>(actions: T): T {
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  });
  const names = Object.entries(actions)
    .filter(([, action]) => action !== undefined)
    .map(([name]) => name)
    .join('\n');
  return useMemo(
    () =>
      Object.fromEntries(
        names
          .split('\n')
          .map((name) => [
            name,
            (...input: unknown[]) =>
              (
                latest.current as Record<
                  string,
                  ((...input: unknown[]) => unknown) | undefined
                >
              )[name]?.(...input),
          ]),
      ) as T,
    [names],
  );
}
