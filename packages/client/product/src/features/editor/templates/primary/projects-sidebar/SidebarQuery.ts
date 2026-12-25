import { createContext, use } from 'react';

/** What the reader searches the sidebar for; empty while they do not. */
export const SidebarQueryContext = createContext('');

export function useSidebarQuery(): string {
  return use(SidebarQueryContext);
}
