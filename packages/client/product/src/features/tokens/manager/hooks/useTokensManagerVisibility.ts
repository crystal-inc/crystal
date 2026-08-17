import { createContext, use, useCallback, useMemo, useState } from 'react';
import { anchorBesideTriggerFullyOnScreen } from '@/shared/overlays/modalAnchor';
import { MANAGER_MODAL_H, MANAGER_MODAL_W } from '../dimensions';

export interface TokensManagerVisibility {
  readonly open: boolean;
  readonly minimized: boolean;
  readonly anchor: { x: number; y: number } | undefined;
  /** Summon the manager from `trigger`, or restore it if already minimized. */
  toggle(trigger: Element): void;
  close(): void;
  minimize(): void;
  expand(): void;
}

const TokensManagerVisibilityContext =
  createContext<TokensManagerVisibility | null>(null);

export const TokensManagerVisibilityProvider = TokensManagerVisibilityContext;

export function useTokensManagerVisibility(): TokensManagerVisibility {
  const value = use(TokensManagerVisibilityContext);
  if (!value) {
    throw new Error(
      'useTokensManagerVisibility must be used within TokensManagerVisibilityProvider',
    );
  }
  return value;
}

/**
 * Creates the visibility state. Use at the provider level — the manager is a
 * portal-mounted dialog rendered once, above every control that can summon it.
 *
 * The anchor doubles as the open flag: a manager with no anchor has never been
 * placed, so closing forgets it and the next open re-measures the trigger.
 */
export function useTokensManagerVisibilityValue(): TokensManagerVisibility {
  const [anchor, setAnchor] = useState<{ x: number; y: number } | undefined>();
  const [minimized, setMinimized] = useState(false);

  const toggle = useCallback(
    (trigger: Element) => {
      if (anchor) {
        if (minimized) setMinimized(false);
        return;
      }
      // Beside the panel that holds the trigger (so the modal sits next to it,
      // not over it), then clamped fully on-screen — a right-edge pop-out would
      // otherwise push it off.
      setAnchor(
        anchorBesideTriggerFullyOnScreen(trigger, {
          width: MANAGER_MODAL_W,
          height: MANAGER_MODAL_H,
        }),
      );
    },
    [anchor, minimized],
  );

  const close = useCallback(() => {
    setAnchor(undefined);
    setMinimized(false);
  }, []);

  const minimize = useCallback(() => setMinimized(true), []);
  const expand = useCallback(() => setMinimized(false), []);

  return useMemo(
    () => ({
      open: anchor !== undefined,
      minimized,
      anchor,
      toggle,
      close,
      minimize,
      expand,
    }),
    [anchor, minimized, toggle, close, minimize, expand],
  );
}
