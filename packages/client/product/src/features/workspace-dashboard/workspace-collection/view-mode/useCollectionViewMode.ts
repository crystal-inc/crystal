import { useCollectionViewModeStore } from './collectionViewModeStore';

/** The persisted file-collection layout and its setter. */
export function useCollectionViewMode() {
  const mode = useCollectionViewModeStore((state) => state.mode);
  const setMode = useCollectionViewModeStore((state) => state.setMode);
  return { mode, setMode };
}
