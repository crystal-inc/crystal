import type { ReactNode } from 'react'

/** Horizontal top bar slot for toolbars and menus. */
export function EditorTopBar({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0">{children}</div>
}
