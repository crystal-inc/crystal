export type CanvasClickAction =
  | 'create-element'
  | 'select-element'
  | 'edit-element';

/** Extend this list to suppress another click action when a press dismisses an input. Drags remain active. */
export const INPUT_DISMISSAL_BLOCKED_CLICK_ACTIONS: readonly CanvasClickAction[] =
  ['create-element'];

// Event-scoped metadata: no sticky flag survives into the next pointer press.
const inputDismissals = new WeakSet<Event>();
export function markInputDismissal(event: Event): void {
  inputDismissals.add(event);
}
export function wasInputDismissal(event: Event): boolean {
  return inputDismissals.has(event);
}
export function isInputDismissalClickBlocked(
  event: Event,
  action: CanvasClickAction | null,
): boolean {
  return (
    action !== null &&
    inputDismissals.has(event) &&
    INPUT_DISMISSAL_BLOCKED_CLICK_ACTIONS.includes(action)
  );
}

/** Adapter for controls that commit on DOM click rather than a routed pointerup. */
export function createInputDismissalClickGuard(
  action: CanvasClickAction,
  dragThresholdPx: number,
) {
  let press: PointerEvent | null = null;
  let dragged = false;
  return {
    pointerDown(event: PointerEvent) {
      press = event;
      dragged = false;
    },
    pointerMove(event: PointerEvent) {
      if (
        press &&
        event.pointerId === press.pointerId &&
        Math.hypot(
          event.clientX - press.clientX,
          event.clientY - press.clientY,
        ) >= dragThresholdPx
      )
        dragged = true;
    },
    pointerCancel() {
      press = null;
    },
    allowsClick(event: MouseEvent) {
      const blocked =
        event.detail > 0 &&
        press !== null &&
        !dragged &&
        isInputDismissalClickBlocked(press, action);
      press = null;
      return !blocked;
    },
  };
}
