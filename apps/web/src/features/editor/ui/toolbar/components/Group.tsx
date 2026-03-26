import type { ReactNode } from 'react'

interface ToolbarGroupProps {
  children: ReactNode
  className?: string
}

export function ToolbarGroup({ children, className }: ToolbarGroupProps) {
  return (
    <div className={`flex items-center gap-0.5 ${className ?? ''}`}>
      {children}
    </div>
  )
}
