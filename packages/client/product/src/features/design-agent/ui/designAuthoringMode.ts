import { create } from 'zustand';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';

export type DesignAuthoringMode = 'AUTO' | 'SINGLE';

interface DesignAuthoringModeState {
  preferred: DesignAuthoringMode;
  choose(mode: DesignAuthoringMode): void;
}

const saved = editorStorage.get<DesignAuthoringMode>(
  EDITOR_STORAGE_KEYS.designAuthoringMode,
  'AUTO',
);

/** Preference affects new runs only; each accepted request records its own mode. */
export const useDesignAuthoringMode = create<DesignAuthoringModeState>((set) => ({
  preferred: saved === 'SINGLE' ? 'SINGLE' : 'AUTO',
  choose: (preferred) => {
    editorStorage.set(EDITOR_STORAGE_KEYS.designAuthoringMode, preferred);
    set({ preferred });
  },
}));
