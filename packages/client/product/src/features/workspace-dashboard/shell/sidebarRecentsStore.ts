import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface SidebarRecentsState {
  expanded: boolean;
  toggle: () => void;
}

/**
 * Whether the sidebar's Recents are unfolded, remembered on this device.
 * Read it through `useSidebarRecents`, never directly.
 */
export const useSidebarRecentsStore = create<SidebarRecentsState>()(
  persist(
    (set) => ({
      expanded: true,
      toggle: () => set(({ expanded }) => ({ expanded: !expanded })),
    }),
    {
      name: 'dashboard-sidebar-recents',
      partialize: ({ expanded }) => ({ expanded }),
      merge: (persisted, current) =>
        typeof persisted === 'object' &&
        persisted !== null &&
        'expanded' in persisted &&
        typeof persisted.expanded === 'boolean'
          ? { ...current, expanded: persisted.expanded }
          : current,
    },
  ),
);
