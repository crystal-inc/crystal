import type { ReactNode } from 'react'

export interface PanelTabProps {
  label: string
  children: ReactNode
}

/** Single tab pane rendered by PanelTabs when active. */
export function PanelTab({ children }: PanelTabProps) {
  return <div className="flex flex-col flex-1 min-h-0">{children}</div>
}
