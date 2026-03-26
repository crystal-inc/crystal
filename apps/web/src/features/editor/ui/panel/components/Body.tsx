import type { ReactNode } from 'react'

interface PanelBodyProps {
  children: ReactNode
}

export function PanelBody({ children }: PanelBodyProps) {
  return <div className="overflow-y-auto flex-1">{children}</div>
}
