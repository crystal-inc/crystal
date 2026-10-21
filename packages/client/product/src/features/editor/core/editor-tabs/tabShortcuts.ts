export const TAB_SHORTCUT_EVENT = 'crystal:tab-shortcut';
export const COMMAND_MODIFIER_EVENT = 'crystal:command-modifier';

declare global {
  interface WindowEventMap {
    'crystal:tab-shortcut': CustomEvent<number>;
    'crystal:command-modifier': CustomEvent<boolean>;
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
