import { COMMAND_MODIFIER_EVENT } from './tabShortcuts';

const HINT_DELAY = 500;

/** Owned by the account's tab provider, so a workspace navigation does not
 * restart an in-progress Command hold or lose an already-visible hint. */
export function createCommandKeyHints() {
  const state = { pressed: false, timer: 0 };
  let visible = false;
  const listeners = new Set<() => void>();
  const publish = (next: boolean) => {
    if (visible === next) return;
    visible = next;
    for (const listener of listeners) listener();
  };
  return {
    getSnapshot: () => visible,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    attach: () => {
      const update = (pressed: boolean) => {
        if (state.pressed === pressed) return;
        state.pressed = pressed;
        window.clearTimeout(state.timer);
        state.timer = 0;
        if (pressed)
          state.timer = window.setTimeout(() => {
            state.timer = 0;
            if (state.pressed) publish(true);
          }, HINT_DELAY);
        else publish(false);
      };
      const keys = (event: KeyboardEvent | PointerEvent) =>
        update(
          event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey,
        );
      const native = (event: CustomEvent<boolean>) =>
        update(event.detail === true);
      const blur = () => update(false);
      const visibility = () => {
        if (document.hidden) update(false);
      };
      window.addEventListener('keydown', keys, true);
      window.addEventListener('keyup', keys, true);
      window.addEventListener('pointermove', keys, true);
      window.addEventListener(COMMAND_MODIFIER_EVENT, native);
      window.addEventListener('blur', blur);
      document.addEventListener('visibilitychange', visibility);
      return () => {
        window.clearTimeout(state.timer);
        state.pressed = false;
        state.timer = 0;
        publish(false);
        window.removeEventListener('keydown', keys, true);
        window.removeEventListener('keyup', keys, true);
        window.removeEventListener('pointermove', keys, true);
        window.removeEventListener(COMMAND_MODIFIER_EVENT, native);
        window.removeEventListener('blur', blur);
        document.removeEventListener('visibilitychange', visibility);
      };
    },
  };
}
