import {
  usePrototypeFocusStore,
  type PrototypeFocus,
} from '../stores/prototypeFocus';

/** The focused prototype interaction of this view, and how to change it. */
export function usePrototypeFocus(): {
  readonly focused: PrototypeFocus | null;
  focus(focus: PrototypeFocus | null): void;
} {
  const focused = usePrototypeFocusStore((s) => s.focused);
  const focus = usePrototypeFocusStore((s) => s.focus);
  return { focused, focus };
}
