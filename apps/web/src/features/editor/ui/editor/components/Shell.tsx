import type { ReactNode } from 'react'
import { WindowDragRegion } from '@/shared/components/WindowDragRegion'

/** Full viewport flex container. Includes macOS drag region. */
export function EditorShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex h-screen flex-col overflow-hidden">
      <WindowDragRegion />
      {children}
    </div>
  )
}
