import { create } from 'zustand';

/** One interaction the user is pointing at: a noodle clicked on the canvas,
 *  or a row opened in the Prototype tab. */
export interface PrototypeFocus {
  readonly nodeId: string;
  readonly interactionId: string;
}

/**
 * Which prototype interaction is focused in this view. Shared by the canvas
 * connection layer (clicking a noodle focuses it; the focused noodle is drawn
 * emphasised) and the Prototype tab (the focused row is open). Per-view and
 * transient — never document state.
 */
export interface PrototypeFocusState {
  readonly focused: PrototypeFocus | null;
  focus(focus: PrototypeFocus | null): void;
}

export const usePrototypeFocusStore = create<PrototypeFocusState>((set) => ({
  focused: null,
  focus: (focused) => set({ focused }),
}));
