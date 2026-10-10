/**
 * Per-user active page store. The workspace document (Y.Doc) tracks every
 * page's identity and data, but which page a given client has focused is
 * client-local — it's not synced through Yjs. Two users viewing the same
 * multiplayer doc can sit on different pages.
 */

import { create } from 'zustand';

interface ActivePageState {
  activePageId: string | null;
  setActivePageId: (id: string | null) => void;
}

export const createActivePageStore = () =>
  create<ActivePageState>((set) => ({
    activePageId: null,
    setActivePageId: (activePageId) => set({ activePageId }),
  }));

export const useActivePageStore = createActivePageStore();
export function useActivePage(): {
  id: string | null;
  set: (id: string | null) => void;
} {
  const id = useActivePageStore((s) => s.activePageId);
  const set = useActivePageStore((s) => s.setActivePageId);
  return { id, set };
}
