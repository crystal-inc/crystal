import { useMemo, type ReactNode } from 'react'
import { ToolbarContext, type ToolbarContextValue } from '../context/ToolbarContext'

interface ToolbarProviderProps {
  orientation: 'horizontal' | 'vertical'
  variant?: 'compact' | 'default'
  children: ReactNode
}

export function ToolbarProvider({
  orientation,
  variant = 'default',
  children,
}: ToolbarProviderProps) {
  const value = useMemo<ToolbarContextValue>(
    () => ({
      state: { orientation, variant },
      actions: {},
      meta: {},
    }),
    [orientation, variant],
  )

  return (
    <ToolbarContext value={value}>
      {children}
    </ToolbarContext>
  )
}
