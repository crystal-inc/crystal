import { useEffect } from 'react';

/**
 * Run an effect once on mount; cleanup runs on unmount.
 *
 * Escape hatch for the `no-useEffect` rule. Use ONLY when synchronizing
 * with an external system whose lifecycle naturally maps to "setup on
 * mount, teardown on unmount":
 *
 *   - DOM integration (focus, scroll, dialog open/close)
 *   - Browser API subscriptions (window event listeners, IntersectionObserver)
 *   - Third-party widget lifecycles
 *   - Event-bus / pub-sub subscriptions whose source has stable identity
 *
 * For the common cases prefer:
 *
 *   | Instead of useEffect for…              | Use                   |
 *   | -------------------------------------- | --------------------- |
 *   | Deriving state from props/other state  | Inline expression     |
 *   | Reacting to user actions               | Event handlers        |
 *   | Resetting state when an id changes     | `key` prop            |
 *   | Subscribing to an external store       | `useSyncExternalStore`|
 *
 * If the mount-effect needs to react to a changing prop, use `key` on the
 * parent so the component fully remounts — it's almost always cleaner than
 * adding the prop to a dependency array.
 */
// eslint-disable-next-line react-hooks/exhaustive-deps
export function useMountEffect(effect: () => void | (() => void)): void {
  // eslint-disable-next-line no-restricted-syntax
  useEffect(effect, []);
}
