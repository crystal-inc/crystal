import { createContext, useCallback, useMemo, useState } from 'react';

/**
 * A way for something opened ON TOP of an overlay to keep that overlay up.
 *
 * Stacked overlays each dismiss on their own — Escape, an outside press — and
 * nothing ties the one underneath to the one on top. Whichever handler takes
 * the key or the press first would put the host away while a question it owns
 * (a confirmation, say) is still open over it. `hold()` says "not now" until
 * the returned release is called.
 */
export interface DismissHold {
  /** Keep the owning overlay up. Idempotent release. */
  hold(): () => void;
}

/** The nearest dismissable overlay's hold, or `null` outside one. */
export const DismissHoldContext = createContext<DismissHold | null>(null);

/**
 * The OWNER side: an overlay provides `hold` to its content through
 * `DismissHoldContext` and wraps its own close in `guard`, which refuses while
 * anything is held.
 */
export function useDismissHoldOwner(): {
  readonly hold: DismissHold;
  readonly held: boolean;
  readonly guard: (close: () => void) => () => void;
} {
  const [holds, setHolds] = useState(0);
  const hold = useMemo<DismissHold>(
    () => ({
      hold() {
        setHolds((count) => count + 1);
        let released = false;
        return () => {
          if (released) return;
          released = true;
          setHolds((count) => count - 1);
        };
      },
    }),
    [],
  );
  const held = holds > 0;
  const guard = useCallback(
    (close: () => void) => (held ? () => {} : close),
    [held],
  );
  return { hold, held, guard };
}
