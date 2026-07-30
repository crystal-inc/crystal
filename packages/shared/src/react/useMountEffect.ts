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
export function useMountEffect(effect: () => void | (() => void)): void {
  // The one deliberate raw `useEffect` in the repo: this function IS the
  // sanctioned escape hatch, so the empty dep array is the whole point.
  // Consumers that ban `useEffect` (apps/web's `no-restricted-syntax` rule) call
  // this instead. No eslint-disable directive here — @repo/shared lints with the
  // pure-TS `base` config, which enables neither that ban nor
  // react-hooks/exhaustive-deps, so a directive would be a dead comment
  // masquerading as enforcement (see eslint.config.js).
  useEffect(effect, []);
}
