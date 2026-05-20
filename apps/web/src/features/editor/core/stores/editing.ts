import { create } from 'zustand';

interface EditingStoreState {
  nodeId: string | null;
  cursorPos: number;
  selectionStart: number | null;
  selectionEnd: number | null;
  cursorVisible: boolean;

  enterEditing: (nodeId: string) => void;
  exitEditing: () => void;
  updateCursor: (pos: number, selStart: number | null, selEnd: number | null) => void;
  setCursorVisible: (visible: boolean) => void;
}

export const useEditingStore = create<EditingStoreState>((set) => ({
  nodeId: null,
  cursorPos: 0,
  selectionStart: null,
  selectionEnd: null,
  cursorVisible: true,

  enterEditing: (nodeId) => {
    console.log('[text-editingstore] enterEditing', { nodeId });
    set({ nodeId, cursorPos: 0, selectionStart: null, selectionEnd: null, cursorVisible: true });
  },

  exitEditing: () => {
    console.log('[text-editingstore] exitEditing fired');
    set({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null, cursorVisible: true });
  },

  updateCursor: (cursorPos, selectionStart, selectionEnd) =>
    set({ cursorPos, selectionStart, selectionEnd, cursorVisible: true }),

  setCursorVisible: (cursorVisible) => set({ cursorVisible }),
}));
