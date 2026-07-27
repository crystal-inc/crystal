import { useMemo, type ReactNode } from 'react'
import { ToolbarContext, type ToolbarContextValue } from '../context/ToolbarContext'

interface ToolbarProviderProps {
  orientation: 'horizontal' | 'vertical'
  variant?: 'compact' | 'default'
  selectionOwner?: 'tool' | 'ai'
  children: ReactNode
}

/** Provides toolbar layout and selection state to compound children. */
export function ToolbarProvider({
  orientation,
  variant = 'default',
  selectionOwner = 'tool',
  children,
}: ToolbarProviderProps) {
  const value = useMemo<ToolbarContextValue>(
    () => ({
      state: { orientation, variant, selectionOwner },
      actions: {},
      meta: {},
    }),
    [orientation, variant, selectionOwner],
  )

  return (
    <ToolbarContext value={value}>
      {children}
    </ToolbarContext>
  )
}
