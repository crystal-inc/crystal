import { create } from 'zustand';

/** What the properties panel edits: the design itself, or how it plays. */
export type PropertiesPanelMode = 'design' | 'prototype';

interface PropertiesPanelModeState {
  readonly mode: PropertiesPanelMode;
  setMode(mode: PropertiesPanelMode): void;
  /** Design ↔ Prototype: the mode shortcut. */
  toggle(): void;
}

/**
 * The editor's Design | Prototype mode. Session state of this tab, not
 * document state: switching never touches the file, and nothing but the user
 * switching it (the panel tabs, the shortcut, the canvas chip) turns it off —
 * clearing the selection keeps it. The canvas reads it too: prototype
 * connections are drawn only while Prototype is on.
 */
export const usePropertiesPanelModeStore = create<PropertiesPanelModeState>(
  (set) => ({
    mode: 'design',
    setMode: (mode) => set({ mode }),
    toggle: () =>
      set(({ mode }) => ({
        mode: mode === 'prototype' ? 'design' : 'prototype',
      })),
  }),
);
