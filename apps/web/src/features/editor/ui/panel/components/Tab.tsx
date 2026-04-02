import type { ReactNode } from 'react'

export interface PanelTabProps {
  label: string
  children: ReactNode
}

/** Single tab pane rendered by PanelTabs when active. */
export function PanelTab({ children }: PanelTabProps) {
  return <>{children}</>
}
