import { createContext, use } from 'react';

interface SidebarContextValue {
  /** The sidebar's element, for the controls that fold it. */
  readonly id: string;
  /** Folded, it is a column of icons with no room for words. */
  readonly open: boolean;
  /** Absent where the sidebar does not fold. */
  readonly setOpen?: (open: boolean) => void;
}

/** Null outside a sidebar, for what is shown both in one and elsewhere. */
export const SidebarContext = createContext<SidebarContextValue | null>(null);

export function useSidebar(): SidebarContextValue {
  const sidebar = use(SidebarContext);
  if (!sidebar) throw new Error('useSidebar must be used inside a Sidebar');
  return sidebar;
}
