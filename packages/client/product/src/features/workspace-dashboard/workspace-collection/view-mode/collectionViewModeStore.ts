import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** How a collection of files is laid out: preview cards, or one row per file. */
export type CollectionViewMode = 'grid' | 'list';

export const DEFAULT_COLLECTION_VIEW_MODE: CollectionViewMode = 'grid';

interface CollectionViewModeState {
  mode: CollectionViewMode;
  setMode: (mode: CollectionViewMode) => void;
}

function isCollectionViewMode(value: unknown): value is CollectionViewMode {
  return value === 'grid' || value === 'list';
}

/**
 * The person's chosen file-collection layout, remembered on this device and
 * shared by every collection (dashboard bands, Drafts, Favorites, projects).
 * Read it through `useCollectionViewMode`, never directly.
 */
export const useCollectionViewModeStore = create<CollectionViewModeState>()(
  persist(
    (set) => ({
      mode: DEFAULT_COLLECTION_VIEW_MODE,
      setMode: (mode) => set({ mode }),
    }),
    {
      name: 'workspace-collection-view-mode',
      partialize: ({ mode }) => ({ mode }),
      merge: (persisted, current) => {
        const stored =
          typeof persisted === 'object' &&
          persisted !== null &&
          'mode' in persisted
            ? persisted.mode
            : undefined;
        return isCollectionViewMode(stored)
          ? { ...current, mode: stored }
          : current;
      },
    },
  ),
);
