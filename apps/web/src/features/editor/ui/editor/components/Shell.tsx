import type { ReactNode } from 'react'

/** Full viewport flex container. */
export function EditorShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex h-screen flex-col overflow-hidden">
      {children}
    </div>
  )
}
