import { useSyncExternalStore } from 'react';

/**
 * Set when an account finishes its onboarding on this device: the product then opens the welcome
 * canvas once. Kept in memory only, so a reload or another device never opens a second copy.
 */
let pending: { readonly userId: string; claimed: boolean } | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function requestStarterCanvas(userId: string): void {
  pending = { userId, claimed: false };
  emit();
}

/** True for the one caller that may open the canvas for `userId`. */
export function claimStarterCanvas(userId: string): boolean {
  if (!pending || pending.userId !== userId || pending.claimed) return false;
  pending.claimed = true;
  return true;
}

export function settleStarterCanvas(): void {
  pending = null;
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The account the welcome canvas waits to be opened for, if any. */
export function useStarterCanvasRequest(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => pending?.userId ?? null,
    () => null,
  );
}
