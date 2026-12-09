import { useSyncExternalStore } from 'react';
import { TOUR_COACH_MARK_ATTRIBUTE } from '../coachMark';

let held = false;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (held === next) return;
  held = next;
  for (const listener of [...listeners]) listener();
}
/** A press on the coach mark is the user answering it, not a gesture elsewhere. */
function press(event: PointerEvent): void {
  if (
    event.target instanceof Element &&
    event.target.closest(`[${TOUR_COACH_MARK_ATTRIBUTE}]`)
  )
    return;
  set(true);
}
const release = () => set(false);

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', release);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener('pointerdown', press, true);
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('pointercancel', release, true);
    window.removeEventListener('blur', release);
    held = false;
  };
}

/** A pointer is pressed somewhere: a drag, a draw or a click is under way. */
export function usePointerHeld(): boolean {
  return useSyncExternalStore(subscribe, () => held);
}
