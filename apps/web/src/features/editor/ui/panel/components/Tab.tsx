import type { ReactNode } from 'react'

export interface PanelTabProps {
  label: string
  children: ReactNode
}

export function PanelTab({ children }: PanelTabProps) {
  return <>{children}</>
}
