import type { ReactNode } from 'react'

interface PanelBodyProps {
  children: ReactNode
}

/** Scrollable panel body area. */
export function PanelBody({ children }: PanelBodyProps) {
  return <div className="overflow-y-auto flex-1">{children}</div>
}
