export const TAB_SHORTCUT_EVENT = 'crystal:tab-shortcut';
export const COMMAND_MODIFIER_EVENT = 'crystal:command-modifier';
export const CLOSE_TAB_EVENT = 'crystal:close-tab';

declare global {
  interface WindowEventMap {
    'crystal:tab-shortcut': CustomEvent<number>;
    'crystal:command-modifier': CustomEvent<boolean>;
    'crystal:close-tab': Event;
  }
}

export function requestTabShortcut(number: number) {
  if (Number.isInteger(number) && number >= 1 && number <= 9)
    window.dispatchEvent(
      new CustomEvent(TAB_SHORTCUT_EVENT, { detail: number }),
    );
}
export function reportCommandModifier(pressed: boolean) {
  window.dispatchEvent(
    new CustomEvent(COMMAND_MODIFIER_EVENT, { detail: pressed }),
  );
}

/** ⌘W from a surface the editor's own key handling does not see. */
export function requestCloseTab() {
  window.dispatchEvent(new Event(CLOSE_TAB_EVENT));
}
