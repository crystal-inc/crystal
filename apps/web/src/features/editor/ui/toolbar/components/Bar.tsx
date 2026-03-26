import type { ReactNode } from 'react'
import { Pill } from '@repo/ui-kit/containers/Pill'
import { useToolbarContext } from '../context/ToolbarContext'

interface ToolbarBarProps {
  children: ReactNode
  className?: string
}

/** Glass pill wrapper that lays out toolbar items horizontally or vertically. */
export function ToolbarBar({ children, className }: ToolbarBarProps) {
  const { state } = useToolbarContext()
  const direction = state.orientation === 'horizontal' ? 'flex-row' : 'flex-col'

  return (
    <Pill className={`${direction} ${className ?? ''}`}>
      {children}
    </Pill>
  )
}
